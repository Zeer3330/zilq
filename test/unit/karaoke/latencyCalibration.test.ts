import { describe, expect, it } from 'vitest';

import { estimateOffsetMs, makeClickTrain } from '../../../src/karaoke/monitor/latencyCalibration';

// test/unit/karaoke/latencyCalibration.test.ts
// 环回校准的纯信号部分：合成 click、加已知延迟和噪声，验证估计精度与「没测到」的判定。

const RATE = 48000;

/** 把信号整体右移 delayMs（正数 = 录回的更晚），再掺一点噪声。 */
const delayedCopy = (signal: Float32Array, delayMs: number, noise = 0): Float32Array => {
    const shift = Math.round((delayMs / 1000) * RATE);
    const out = new Float32Array(signal.length + shift);
    let seed = 12345;
    for (let i = 0; i < out.length; i += 1) {
        const value = i >= shift ? signal[i - shift] : 0;
        seed = (seed * 1103515245 + 12345) & 0x7fffffff;
        const noiseValue = noise ? ((seed / 0x7fffffff) * 2 - 1) * noise : 0;
        out[i] = value + noiseValue;
    }
    return out;
};

describe('makeClickTrain', () => {
    it('builds a finite, peak-limited train of the requested length', () => {
        const train = makeClickTrain(RATE);
        expect(train.length).toBeGreaterThan(RATE * 1.2);
        let peak = 0;
        for (let i = 0; i < train.length; i += 1) {
            expect(Number.isFinite(train[i])).toBe(true);
            peak = Math.max(peak, Math.abs(train[i]));
        }
        expect(peak).toBeLessThanOrEqual(Math.pow(10, -6 / 20) + 1e-6);
        expect(peak).toBeGreaterThan(0.4);
    });

    it('returns an empty buffer for an invalid rate', () => {
        expect(makeClickTrain(0).length).toBe(0);
        expect(makeClickTrain(Number.NaN).length).toBe(0);
    });
});

describe('estimateOffsetMs', () => {
    it('recovers a known lag within 2 ms in clean conditions', () => {
        const reference = makeClickTrain(RATE);
        for (const lag of [12, 37, 96, 210]) {
            const recorded = delayedCopy(reference, lag);
            const measured = estimateOffsetMs(recorded, reference, RATE);
            expect(measured).not.toBeNull();
            expect(Math.abs((measured as number) - lag)).toBeLessThanOrEqual(2);
        }
    });

    it('still finds the lag with moderate room noise', () => {
        const reference = makeClickTrain(RATE);
        const recorded = delayedCopy(reference, 64, 0.02);
        const measured = estimateOffsetMs(recorded, reference, RATE);
        expect(measured).not.toBeNull();
        expect(Math.abs((measured as number) - 64)).toBeLessThanOrEqual(2);
    });

    it('returns null when there is no signal', () => {
        const reference = makeClickTrain(RATE);
        expect(estimateOffsetMs(new Float32Array(reference.length), reference, RATE)).toBeNull();
        expect(estimateOffsetMs(new Float32Array(0), reference, RATE)).toBeNull();
    });
});
