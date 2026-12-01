import { describe, expect, it } from 'vitest';

import { gainToTarget, measureLufs } from '../../../src/karaoke/record/loudness';

// test/unit/karaoke/loudness.test.ts
// 纯响度换算：LUFS 的门限/静音处理，以及增益公式。精确校准用真机，这里守方向和边界。

const RATE = 48000;

const sine = (amplitude: number, freq: number, seconds: number) => {
    const frames = Math.round(RATE * seconds);
    const left = new Float32Array(frames);
    const right = new Float32Array(frames);
    for (let i = 0; i < frames; i += 1) {
        const value = amplitude * Math.sin((2 * Math.PI * freq * i) / RATE);
        left[i] = value;
        right[i] = value;
    }
    return { left, right };
};

describe('measureLufs', () => {
    it('reports -Infinity for silence', () => {
        expect(measureLufs({ left: new Float32Array(RATE), right: new Float32Array(RATE) }, RATE))
            .toBe(-Infinity);
        expect(measureLufs({ left: new Float32Array(0), right: new Float32Array(0) }, RATE))
            .toBe(-Infinity);
    });

    it('gives a stable, monotone reading for a 1 kHz sine at two levels', () => {
        // 1 kHz 落在 K 加权几乎 unity 的区间；电平差 20 dB，LUFS 差也应接近 20。
        const loud = measureLufs(sine(0.5, 1000, 1.2), RATE);
        const quiet = measureLufs(sine(0.05, 1000, 1.2), RATE);
        expect(Number.isFinite(loud)).toBe(true);
        expect(loud - quiet).toBeCloseTo(20, 0);
    });

    it('rejects an invalid rate', () => {
        expect(measureLufs(sine(0.5, 1000, 1), 0)).toBe(-Infinity);
    });
});

describe('gainToTarget', () => {
    it('converts a loudness difference into a linear gain', () => {
        expect(gainToTarget(-20, -14)).toBeCloseTo(Math.pow(10, 6 / 20), 6);
        expect(gainToTarget(-14, -14)).toBeCloseTo(1, 6);
    });

    it('does not boost silence', () => {
        expect(gainToTarget(-Infinity, -14)).toBe(1);
        expect(gainToTarget(-20, Number.NaN)).toBe(1);
    });
});
