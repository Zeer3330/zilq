import { describe, expect, it } from 'vitest';

import { correctTargetsOf, correctVocal } from '../../../src/karaoke/record/pitchCorrect';
import { detectPitch } from '../../../src/karaoke/pitch';

// test/unit/karaoke/pitchCorrect.test.ts
// 规则版修音：正弦唱低 100 音分，修音后测到的音高应该更接近目标；强度 0 不动，超过 ±200 音分不动。

const RATE = 44100;

/** 一段正弦 + 两端静音，模拟一个音符。 */
const toneOf = (seconds: number, frequency: number, gain = 0.5): Float32Array => {
    const frames = Math.round(seconds * RATE);
    const data = new Float32Array(frames);
    for (let i = 0; i < frames; i += 1) {
        const t = i / RATE;
        // 两端 20 ms 淡入淡出，避免边界突变影响 YIN。
        const fade = Math.min(1, t / 0.02, (seconds - t) / 0.02);
        data[i] = Math.sin(2 * Math.PI * frequency * t) * gain * Math.max(0, fade);
    }
    return data;
};

const midiOfFrequency = (frequency: number): number => 69 + 12 * Math.log2(frequency / 440);
const frequencyOfMidi = (midi: number): number => 440 * Math.pow(2, (midi - 69) / 12);

/** 相邻采样最大跳变：单样本断层就是听感上的「电流声 / 一帧卡顿」。 */
const maxJump = (data: Float32Array, from: number, to: number): number => {
    let peak = 0;
    for (let i = Math.max(1, from); i < Math.min(data.length, to); i += 1) {
        peak = Math.max(peak, Math.abs(data[i] - data[i - 1]));
    }
    return peak;
};

/** 取中段测音高，避开淡入淡出。 */
const measuredMidi = (data: Float32Array): number => {
    const from = Math.round(data.length * 0.4);
    const window = data.subarray(from, from + Math.round(0.06 * RATE));
    const pitch = detectPitch(window, RATE);
    expect(pitch).not.toBeNull();
    return pitch!.midi;
};

describe('修音', () => {
    it('唱低 1 个半音、强度 100% 时抬回目标（与目标差 ≤25 音分）', () => {
        const target = 57;
        const vocal = toneOf(1, frequencyOfMidi(target - 1));
        const before = measuredMidi(vocal);
        const out = correctVocal(vocal, RATE, [{ start: 0, end: 1, midi: target, line: 0 }], { strength: 1 });
        // 用同一个检测器量输入与输出，只断言「与目标的距离」：检测器本身有固定偏差，不该混进这条用例。
        expect(Math.abs(measuredMidi(out) - target) * 100).toBeLessThan(25);
    });

    it('升调（重采样变短）时接缝不出现单样本断层', () => {
        const target = 57;
        const vocal = toneOf(1.2, frequencyOfMidi(target - 1));
        const out = correctVocal(vocal, RATE, [{ start: 0, end: 1, midi: target, line: 0 }], { strength: 1 });
        // 原声是 220 Hz 左右的正弦，正常相邻差约 0.02；断层会直接跳到 0.5 量级。
        expect(maxJump(out, 0, Math.round(1.1 * RATE))).toBeLessThan(0.08);
    });

    it('降调（重采样变长）时段末接得上后面未修的采样', () => {
        const target = 57;
        const vocal = toneOf(1.2, frequencyOfMidi(target + 1));
        const out = correctVocal(vocal, RATE, [{ start: 0, end: 1, midi: target, line: 0 }], { strength: 1 });
        expect(maxJump(out, Math.round(0.8 * RATE), Math.round(1.1 * RATE))).toBeLessThan(0.08);
    });

    it('强度 0 原样返回（复制一份）', () => {
        const vocal = toneOf(0.5, 220);
        const out = correctVocal(vocal, RATE, [{ start: 0, end: 0.5, midi: 60, line: 0 }], { strength: 0 });
        expect(Array.from(out)).toEqual(Array.from(vocal));
        expect(out).not.toBe(vocal);
    });

    it('强度 50% 只补偿一半', () => {
        const target = 60;
        const vocal = toneOf(1, frequencyOfMidi(target - 1));
        const before = measuredMidi(vocal);
        const full = correctVocal(vocal, RATE, [{ start: 0, end: 1, midi: target, line: 0 }], { strength: 1 });
        const half = correctVocal(vocal, RATE, [{ start: 0, end: 1, midi: target, line: 0 }], { strength: 0.5 });
        const fullShift = measuredMidi(full) - before;
        const halfShift = measuredMidi(half) - before;
        expect(Math.abs(fullShift)).toBeGreaterThan(0.3);
        expect(Math.abs(halfShift - fullShift / 2)).toBeLessThan(0.12);
    });

    it('勾掉的行整句不动', () => {
        const target = 57;
        const vocal = toneOf(1, frequencyOfMidi(target - 1));
        const out = correctVocal(vocal, RATE, [{ start: 0, end: 1, midi: target, line: 3 }], {
            strength: 1,
            excludeLines: new Set([3]),
        });
        expect(Array.from(out)).toEqual(Array.from(vocal));
    });

    it('超过 ±200 音分的偏差不硬拉', () => {
        const vocal = toneOf(1, frequencyOfMidi(60));
        const out = correctVocal(vocal, RATE, [{ start: 0, end: 1, midi: 64, line: 0 }], { strength: 1 });
        expect(Array.from(out)).toEqual(Array.from(vocal));
    });

    it('目标按音符中点归属到行', () => {
        const targets = correctTargetsOf(
            [{ start: 1, end: 2, midi: 60 }, { start: 4, end: 5, midi: 62 }],
            [{ index: 7, start: 0.5, end: 2.5 }, { index: 8, start: 3.5, end: 5.5 }],
        );
        expect(targets.map(target => target.line)).toEqual([7, 8]);
    });
});
