import { describe, expect, it } from 'vitest';

import { applyBus, initialGainsFromRatio, LIMIT_CEILING, mixSamples, TARGET_LUFS } from '../../../src/karaoke/record/mixStems';
import { measureLufs } from '../../../src/karaoke/record/loudness';

// test/unit/karaoke/mixStems.test.ts
// 完成页拖滑杆时真正跑的那一遍混音：增益怎么进、混响湿声加在哪一边、越界怎么夹。

describe('mixSamples', () => {
    it('applies vocal and backing gains independently', () => {
        const left = new Float32Array(2);
        const right = new Float32Array(2);
        mixSamples({
            outLeft: left,
            outRight: right,
            vocal: Float32Array.from([1, -0.5]),
            wet: null,
            backingLeft: Float32Array.from([0.2, 0.4]),
            backingRight: Float32Array.from([0.6, 0.8]),
            vocalGain: 0.5,
            backingGain: 0.25,
        });
        expect(left[0]).toBeCloseTo(0.55, 5);
        expect(left[1]).toBeCloseTo(-0.15, 5);
        expect(right[0]).toBeCloseTo(0.65, 5);
        expect(right[1]).toBeCloseTo(-0.05, 5);
    });

    it('adds reverb wet only to the vocal, to both channels', () => {
        const left = new Float32Array(1);
        const right = new Float32Array(1);
        mixSamples({
            outLeft: left,
            outRight: right,
            vocal: Float32Array.from([0.5]),
            wet: { left: Float32Array.from([0.2]), right: Float32Array.from([0.2]) },
            backingLeft: Float32Array.from([0.1]),
            backingRight: Float32Array.from([-0.1]),
            vocalGain: 1,
            backingGain: 1,
        });
        expect(left[0]).toBeCloseTo(0.8, 5);
        expect(right[0]).toBeCloseTo(0.6, 5);
    });

    it('clamps gains to 0..2 and falls back to 1 for a missing value', () => {
        const left = new Float32Array(1);
        const right = new Float32Array(1);
        mixSamples({
            outLeft: left,
            outRight: right,
            vocal: Float32Array.from([1]),
            wet: null,
            backingLeft: Float32Array.from([1]),
            backingRight: Float32Array.from([1]),
            vocalGain: 5,
            backingGain: Number.NaN,
        });
        // 人声 1 × 上限 2，伴奏 1 × 缺省 1 → 3。
        expect(left[0]).toBeCloseTo(3, 5);
        expect(right[0]).toBeCloseTo(3, 5);
    });
});

describe('applyBus', () => {
    const RATE = 48000;

    it('caps every sample at the −1 dB ceiling even for clipped input', () => {
        const left = Float32Array.from({ length: RATE }, () => 3);
        const right = Float32Array.from({ length: RATE }, () => -3);
        applyBus(left, right, RATE);
        for (let i = 0; i < left.length; i += 1) {
            expect(Math.abs(left[i])).toBeLessThanOrEqual(LIMIT_CEILING + 1e-6);
            expect(Math.abs(right[i])).toBeLessThanOrEqual(LIMIT_CEILING + 1e-6);
        }
    });

    it('normalises a 1 kHz sine to roughly the target loudness', () => {
        const frames = RATE * 2;
        const left = new Float32Array(frames);
        const right = new Float32Array(frames);
        for (let i = 0; i < frames; i += 1) {
            left[i] = 0.05 * Math.sin((2 * Math.PI * 1000 * i) / RATE);
            right[i] = left[i];
        }
        applyBus(left, right, RATE);
        const measured = measureLufs({ left, right }, RATE);
        expect(Math.abs(measured - TARGET_LUFS)).toBeLessThan(1);
    });

    it('leaves silence silent', () => {
        const left = new Float32Array(RATE);
        const right = new Float32Array(RATE);
        applyBus(left, right, RATE);
        expect(left.every(value => value === 0)).toBe(true);
    });
});

describe('initialGainsFromRatio', () => {
    it('stays 1:1 with no reference', () => {
        expect(initialGainsFromRatio(null)).toEqual({ vocalGain: 1, backingGain: 1 });
        expect(initialGainsFromRatio(Number.NaN)).toEqual({ vocalGain: 1, backingGain: 1 });
    });

    it('raises vocal and lowers backing for a vocal-forward reference', () => {
        const gains = initialGainsFromRatio(2);
        expect(gains.vocalGain).toBeGreaterThan(1);
        expect(gains.backingGain).toBeLessThan(1);
        expect(gains.vocalGain / gains.backingGain).toBeCloseTo(2, 5);
    });

    it('clamps extreme references into 0.5..1.5', () => {
        const high = initialGainsFromRatio(100);
        const low = initialGainsFromRatio(0.01);
        for (const gains of [high, low]) {
            expect(gains.vocalGain).toBeGreaterThanOrEqual(0.5);
            expect(gains.vocalGain).toBeLessThanOrEqual(1.5);
            expect(gains.backingGain).toBeGreaterThanOrEqual(0.5);
            expect(gains.backingGain).toBeLessThanOrEqual(1.5);
        }
    });
});
