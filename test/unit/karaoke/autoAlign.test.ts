import { describe, expect, it } from 'vitest';

import { envelopeOf, estimateAlignment, lineOffsetsOf, type AlignLine } from '../../../src/karaoke/record/autoAlign';

// test/unit/karaoke/autoAlign.test.ts
// 自动对齐的纯函数：合成「原唱」与「延迟 + 噪声的翻唱」，看整曲与逐行偏移能不能回到已知值。

const RATE = 48000;

/** 伪随机噪声：固定种子，测试可重复；同一个种子造出的两条噪声不相关。 */
const noiseOf = (length: number, seed: number, level: number): Float32Array => {
    const data = new Float32Array(length);
    let state = seed >>> 0;
    for (let i = 0; i < length; i += 1) {
        state = (state * 1664525 + 1013904223) >>> 0;
        data[i] = ((state / 0xffffffff) * 2 - 1) * level;
    }
    return data;
};

/** 一串短促的能量脉冲（每个 60 ms），模拟只在唱词处有声的原唱轨。 */
const pulsesOf = (length: number, atSec: readonly number[], level = 0.4): Float32Array => {
    const data = new Float32Array(length);
    const noise = noiseOf(length, 7, level);
    atSec.forEach((at) => {
        const start = Math.round(at * RATE);
        const end = Math.min(length, start + Math.round(0.06 * RATE));
        for (let i = start; i < end; i += 1) data[i] = noise[i];
    });
    return data;
};

/** 把信号延后 `delaySec`：结果里第 i 个采样 = 源的第 i - delay 个采样。 */
const delayOf = (signal: Float32Array, delaySec: number): Float32Array => {
    const shift = Math.round(delaySec * RATE);
    const out = new Float32Array(signal.length);
    for (let i = 0; i < signal.length; i += 1) {
        const at = i - shift;
        out[i] = at >= 0 && at < signal.length ? signal[at] : 0;
    }
    return out;
};

const BEATS = [0.5, 1.0, 1.5, 2.0, 2.5, 3.0, 3.5];

describe('能量包络与互相关对齐', () => {
    it('整曲偏移能回到已知延迟（误差 ≤5 ms）', () => {
        const length = RATE * 4;
        const reference = pulsesOf(length, BEATS);
        const vocal = delayOf(reference, 0.12);
        // 麦克风底噪：比参考低 20 dB。
        const noise = noiseOf(length, 424242, 0.02);
        for (let i = 0; i < length; i += 1) vocal[i] += noise[i];
        const result = estimateAlignment(vocal, reference, RATE, []);
        expect(result).not.toBeNull();
        expect(Math.abs(result!.globalMs - 120)).toBeLessThanOrEqual(5);
    });

    it('两行各自不同的偏移：整曲给出一个，逐行给出残差', () => {
        const length = RATE * 4;
        const first = pulsesOf(length, [0.5, 1.0, 1.5]);
        const second = pulsesOf(length, [2.5, 3.0, 3.5]);
        const reference = new Float32Array(length);
        for (let i = 0; i < length; i += 1) reference[i] = first[i] + second[i];
        const vocal = new Float32Array(length);
        const firstDelayed = delayOf(first, 0.08);
        const secondDelayed = delayOf(second, 0.2);
        for (let i = 0; i < length; i += 1) vocal[i] = firstDelayed[i] + secondDelayed[i];
        const lines: AlignLine[] = [
            { index: 0, start: 0, end: 2 },
            { index: 1, start: 2, end: 4 },
        ];
        const result = estimateAlignment(vocal, reference, RATE, lines);
        expect(result).not.toBeNull();
        const byLine = new Map(result!.perLine.map(item => [item.lineIndex, item.offsetMs]));
        // 整曲会落在其中一个偏移附近；另一行相对它必须偏回来。
        const global = result!.globalMs;
        expect(Math.abs(global - 80) <= 5 || Math.abs(global - 200) <= 5).toBe(true);
        if (Math.abs(global - 80) <= 5) {
            expect(byLine.get(0) ?? 0).toBeLessThanOrEqual(5);
            expect(Math.abs((byLine.get(1) ?? 0) - 120)).toBeLessThanOrEqual(6);
        } else {
            expect(Math.abs((byLine.get(0) ?? 0) + 120)).toBeLessThanOrEqual(6);
            expect(Math.abs(byLine.get(1) ?? 0)).toBeLessThanOrEqual(5);
        }
    });

    it('没有人声时不给结果', () => {
        const reference = pulsesOf(RATE * 3, [0.5, 1.5]);
        expect(estimateAlignment(new Float32Array(RATE * 3), reference, RATE, [])).toBeNull();
    });

    it('两条毫不相关的噪声不给结果', () => {
        const reference = noiseOf(RATE * 3, 1, 0.3);
        const vocal = noiseOf(RATE * 3, 2, 0.3);
        expect(estimateAlignment(vocal, reference, RATE, [])).toBeNull();
    });

    it('包络 hop 与采样率无关地换算成毫秒', () => {
        const signal = new Float32Array(RATE);
        signal.fill(0.5);
        const envelope = envelopeOf(signal, RATE, 10);
        expect(envelope).toHaveLength(100);
        expect(envelope[0]).toBeCloseTo(0.5, 3);
    });

    it('逐行偏移表只收真的偏了的那几行，并带上原曲区间', () => {
        const lines: AlignLine[] = [{ index: 0, start: 1, end: 3 }, { index: 1, start: 4, end: 6 }];
        const offsets = lineOffsetsOf({
            globalMs: 100,
            perLine: [{ lineIndex: 1, offsetMs: 80 }, { lineIndex: 0, offsetMs: 0 }],
            confidence: 0.6,
        }, lines);
        // 这句唱晚了 80 ms：表里的平移要把人声往回拉，不能跟整曲的 -delayMs 反着来。
        expect(offsets).toEqual([{ fromSec: 4, toSec: 6, shiftSec: -0.08 }]);
    });
});
