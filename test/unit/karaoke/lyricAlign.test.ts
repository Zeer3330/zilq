import { describe, expect, it } from 'vitest';

import { alignCharsToNotes, buildKaraokeNoteScore, noteScoreCharsOfLine, segmentNotes } from '../../../src/karaoke/lyricAlign';
import { GUIDE_FPS } from '../../../src/karaoke/pitch';
import type { KaraokeGuidePitch } from '../../../src/karaoke/guidePitchRun';
import type { Line } from '../../../src/types';

// test/unit/karaoke/lyricAlign.test.ts
// 音符谱与逐字对齐：合成音高游程 → 音符边界；字序列 + 音符 → DTW 后的逐字时间。

const midiOf = (seconds: number, at: (timeSec: number) => number | null): Float32Array => {
    const frames = Math.ceil(seconds * GUIDE_FPS);
    const midi = new Float32Array(frames);
    for (let frame = 0; frame < frames; frame += 1) {
        const value = at(frame / GUIDE_FPS);
        if (value !== null) midi[frame] = value;
    }
    return midi;
};

const clarityOf = (midi: Float32Array, silent: (timeSec: number) => boolean = () => false): Float32Array => {
    const clarity = new Float32Array(midi.length);
    for (let frame = 0; frame < midi.length; frame += 1) {
        clarity[frame] = midi[frame] > 0 && !silent(frame / GUIDE_FPS) ? 0.9 : 0;
    }
    return clarity;
};

const lineOf = (start: number, count: number, span = 0.5): Line => ({
    words: Array.from({ length: count }, (_, i) => ({
        text: 'a',
        startTime: start + i * span,
        endTime: start + (i + 1) * span,
    })),
    startTime: start,
    endTime: start + count * span,
    fullText: 'a'.repeat(count),
});

describe('帧序列切音符', () => {
    it('两段稳定音高切成两个音，边界在换音处（误差 ≤40 ms）', () => {
        const midi = midiOf(2, timeSec => (timeSec < 1 ? 60 : 64));
        const notes = segmentNotes(midi, clarityOf(midi), undefined);
        expect(notes).toHaveLength(2);
        expect(notes[0].midi).toBeCloseTo(60, 1);
        expect(notes[1].midi).toBeCloseTo(64, 1);
        expect(Math.abs(notes[1].start - 1)).toBeLessThanOrEqual(0.04);
    });

    it('短于一帧残响的孤立点不算音符', () => {
        const midi = midiOf(2, timeSec => (timeSec >= 0.5 && timeSec < 0.54 ? 67 : null));
        expect(segmentNotes(midi, clarityOf(midi), undefined)).toHaveLength(0);
    });

    it('中空一格（40 ms）仍算同一个音', () => {
        const midi = midiOf(1.5, timeSec => (timeSec >= 0.2 && timeSec < 0.9 ? (timeSec >= 0.5 && timeSec < 0.54 ? 0 : 60) : null));
        const notes = segmentNotes(midi, clarityOf(midi), undefined);
        expect(notes).toHaveLength(1);
        expect(notes[0].midi).toBeCloseTo(60, 1);
    });

    it('低能量的串轨高 clarity 音被能量门限挡掉', () => {
        const midi = midiOf(2, timeSec => (timeSec < 1 ? 60 : 76));
        const clarity = clarityOf(midi);
        const energy = new Float32Array(midi.length);
        for (let frame = 0; frame < midi.length; frame += 1) {
            energy[frame] = frame / GUIDE_FPS < 1 ? 0.2 : 0.001;
        }
        const notes = segmentNotes(midi, clarity, energy);
        expect(notes).toHaveLength(1);
        expect(notes[0].midi).toBeCloseTo(60, 1);
    });
});

describe('逐字对齐', () => {
    it('字数与音符数相等时一一对应，区间落在音符内', () => {
        const chars = [
            { char: 'a', start: 0, end: 0.5 },
            { char: 'b', start: 0.5, end: 1.0 },
        ];
        const notes = [{ start: 0.05, end: 0.55, midi: 60 }, { start: 0.6, end: 1.1, midi: 62 }];
        const aligned = alignCharsToNotes(chars, notes);
        expect(aligned[0]).toMatchObject({ char: 'a', midi: 60 });
        expect(aligned[1]).toMatchObject({ char: 'b', midi: 62 });
        expect(aligned[0].start).toBeCloseTo(0.05, 3);
        expect(aligned[1].end).toBeCloseTo(1.1, 3);
    });

    it('拖腔：一个字配一个长音，字铺满整个音符', () => {
        const aligned = alignCharsToNotes([{ char: 'a', start: 1, end: 1.2 }], [{ start: 1, end: 2, midi: 57 }]);
        expect(aligned[0].start).toBeCloseTo(1, 3);
        expect(aligned[0].end).toBeCloseTo(2, 3);
    });

    it('没有音符时原样返回，音高为 null', () => {
        const chars = [{ char: 'a', start: 0, end: 0.4 }];
        expect(alignCharsToNotes(chars, [])).toEqual([{ ...chars[0], midi: null }]);
    });
});

describe('音符谱', () => {
    it('只处理正文歌词行，署名行不出逐字时间', () => {
        const header: Line = { words: [{ text: '作词', startTime: 0, endTime: 1 }], startTime: 0, endTime: 1, fullText: '作词：某人' };
        const guide: KaraokeGuidePitch = {
            midi: midiOf(4, timeSec => (timeSec >= 1 && timeSec < 3 ? 60 : null)),
            clarity: clarityOf(midiOf(4, timeSec => (timeSec >= 1 && timeSec < 3 ? 60 : null))),
        };
        const score = buildKaraokeNoteScore(guide, [header, lineOf(1, 4, 0.5)]);
        expect(score).not.toBeNull();
        expect(score!.chars.every(item => item.line === 1)).toBe(true);
        expect(score!.chars).toHaveLength(4);
    });

    it('行内没有音符时退回行级时间，音高 null', () => {
        const guide: KaraokeGuidePitch = {
            midi: midiOf(3, () => null),
            clarity: new Float32Array(Math.ceil(3 * GUIDE_FPS)),
        };
        expect(buildKaraokeNoteScore(guide, [lineOf(0, 2)])).toBeNull();
    });

    it('逐字时间不越出所在行', () => {
        const line = lineOf(1, 3, 0.4);
        const guide: KaraokeGuidePitch = {
            midi: midiOf(4, timeSec => (timeSec >= 0.95 && timeSec < 2.3 ? 60 : null)),
            clarity: clarityOf(midiOf(4, timeSec => (timeSec >= 0.95 && timeSec < 2.3 ? 60 : null))),
        };
        const score = buildKaraokeNoteScore(guide, [line]);
        expect(score).not.toBeNull();
        score!.chars.forEach((item) => {
            expect(item.start).toBeGreaterThanOrEqual(line.startTime - 1e-6);
            expect(item.end).toBeLessThanOrEqual(line.endTime + 1e-6);
        });
        expect(noteScoreCharsOfLine(score, 0)).toHaveLength(3);
        expect(noteScoreCharsOfLine(score, 5)).toBeNull();
    });
});
