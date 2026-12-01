// test/manual/guide_fixtures_benchmark.ts
// 合成 fixtures 批量跑分：用已知音高的假人声轨走完整条引导音准生成链，
// 再用 metrics.ts 分别看覆盖率、误报和八度错误。没有真实标注数据也能做回归门禁。

import { buildPitchEnvelope, GUIDE_FPS, type GuideNote } from '../../src/karaoke/pitch';
import {
    falseNotesPerMinute, noteCoverage, octaveErrorRate, rawPitchAccuracy, voicingFalseAlarmRate,
    type NoteEvent,
} from '../../src/karaoke/metrics';
import type { KaraokeGuidePitch } from '../../src/karaoke/guidePitchRun';
import type { Line } from '../../src/types';

type Fixture = {
    name: string;
    durationSec: number;
    midiAt: (t: number) => number | null;
    noiseAt?: (t: number) => number;
    energyAt?: (t: number) => number;
    reference: NoteEvent[];
};

const note = (start: number, end: number, midi: number): NoteEvent => ({ start, end, midi });

const fixtures: Fixture[] = [
    {
        name: 'clean-steps',
        durationSec: 4,
        // 用超过 3 个半音的台阶，避免相邻近似音按设计合并成一截。
        midiAt: t => (t < 1 ? 60 : t < 2 ? 64 : t < 3 ? 57 : 62),
        reference: [note(0, 1, 60), note(1, 2, 64), note(2, 3, 57), note(3, 4, 62)],
    },
    {
        name: 'single-octave-glitch',
        durationSec: 4,
        midiAt: t => (t >= 1 && t < 1.08 ? 72 : 60),
        reference: [note(0, 4, 60)],
    },
    {
        name: 'short-gap-fill',
        durationSec: 4,
        midiAt: t => (t >= 1.2 && t < 1.5 ? null : 60),
        reference: [note(0, 4, 60)],
    },
    {
        name: 'accompanion-leak',
        durationSec: 4,
        midiAt: t => (t < 1 ? 60 : t >= 1.2 && t < 1.6 ? 75 : null),
        noiseAt: t => (t >= 1.2 && t < 1.6 ? 0.3 : 0.01),
        // 回到 v4 的单路能量门限：串轨噪声帧本身能量就低。
        energyAt: t => (t < 1 ? 0.2 : 0.001),
        reference: [note(0, 1, 60)],
    },
    {
        name: 'short-noise-cluster',
        durationSec: 6,
        midiAt: t => (t >= 1 && t < 1.4 ? 75 : t >= 4 ? 55 : null),
        reference: [note(4, 6, 55)],
    },
];

const lyricsFor = (durationSec: number): Line[] => {
    const words = Array.from({ length: Math.ceil(durationSec / 0.5) }, (_, i) => ({
        text: 'a',
        startTime: i * 0.5,
        endTime: (i + 1) * 0.5,
    }));
    return [{ words, startTime: 0, endTime: durationSec, fullText: 'a'.repeat(words.length) }];
};

const guideFor = (fixture: Fixture): KaraokeGuidePitch => {
    const frames = Math.ceil(fixture.durationSec * GUIDE_FPS);
    const midi = new Float32Array(frames);
    const clarity = new Float32Array(frames);
    const energy = new Float32Array(frames);
    for (let frame = 0; frame < frames; frame += 1) {
        const t = frame / GUIDE_FPS;
        const value = fixture.midiAt(t);
        if (value !== null) {
            midi[frame] = value;
            clarity[frame] = 0.9;
        }
        energy[frame] = fixture.energyAt?.(t) ?? (value !== null ? 0.2 : 0.001);
    }
    return { midi, clarity, energy };
};

const voicing = (notes: readonly NoteEvent[], frames: number): boolean[] => {
    const out = Array.from({ length: frames }, () => false);
    notes.forEach(({ start, end }) => {
        for (let i = Math.max(0, Math.floor(start * GUIDE_FPS)); i < Math.min(frames, Math.ceil(end * GUIDE_FPS)); i += 1) {
            out[i] = true;
        }
    });
    return out;
};

const thresholds = {
    coverage: 0.8,
    falseNotesPerMinute: 12,
    octaveErrorRate: 0.2,
    voicingFalseAlarmRate: 0.2,
    rpa: 0.75,
};

let failed = false;
console.log('fixture\tcoverage\tfalse/min\toctaveErr\tvoicingFA\tRPA@50');
for (const fixture of fixtures) {
    const guide = guideFor(fixture);
    const estimated: GuideNote[] = buildPitchEnvelope(guide, lyricsFor(fixture.durationSec));
    const frames = guide.midi.length;
    const result = {
        coverage: noteCoverage(fixture.reference, estimated),
        falseNotesPerMinute: falseNotesPerMinute(fixture.reference, estimated, fixture.durationSec),
        octaveErrorRate: octaveErrorRate(fixture.reference, estimated),
        voicingFalseAlarmRate: voicingFalseAlarmRate(
            voicing(fixture.reference, frames),
            voicing(estimated, frames),
        ),
        rpa: rawPitchAccuracy(
            voicing(fixture.reference, frames).map((active, i) => (active ? fixture.reference.find(n => i / GUIDE_FPS >= n.start && i / GUIDE_FPS < n.end)?.midi ?? 0 : 0)),
            voicing(estimated, frames).map((active, i) => (active ? estimated.find(n => i / GUIDE_FPS >= n.start && i / GUIDE_FPS < n.end)?.midi ?? 0 : 0)),
        ),
    };
    console.log([
        fixture.name,
        result.coverage.toFixed(2),
        result.falseNotesPerMinute.toFixed(1),
        result.octaveErrorRate.toFixed(2),
        result.voicingFalseAlarmRate.toFixed(2),
        result.rpa.toFixed(2),
    ].join('\t'));
    const bad = result.coverage < thresholds.coverage
        || result.falseNotesPerMinute > thresholds.falseNotesPerMinute
        || result.octaveErrorRate > thresholds.octaveErrorRate
        || result.voicingFalseAlarmRate > thresholds.voicingFalseAlarmRate
        || result.rpa < thresholds.rpa;
    if (bad) failed = true;
}

if (failed) {
    console.error('至少一条合成 fixture 未达到指标阈值');
    process.exit(1);
}
console.log('全部合成 fixture 通过指标门禁');
