import { describe, expect, it } from 'vitest';

import { makeExciterCurve, VOCAL_CHAIN_PARAMS } from '../../../src/karaoke/record/vocalChain';

// test/unit/karaoke/vocalChain.test.ts
// node 没有 OfflineAudioContext，渲染听感走真机 A/B；这里守参数契约与纯系数生成。

describe('VOCAL_CHAIN_PARAMS', () => {
    it('keeps the original monitor EQ/compressor/limiter values', () => {
        expect(VOCAL_CHAIN_PARAMS.highpassHz).toBe(80);
        expect(VOCAL_CHAIN_PARAMS.mud).toEqual({ frequencyHz: 260, q: 1, gainDb: -3 });
        expect(VOCAL_CHAIN_PARAMS.presence).toEqual({ frequencyHz: 3200, q: 0.9, gainDb: 2.5 });
        expect(VOCAL_CHAIN_PARAMS.compressor).toEqual({
            thresholdDb: -18, kneeDb: 6, ratio: 3, attackSec: 0.01, releaseSec: 0.12,
        });
        expect(VOCAL_CHAIN_PARAMS.limiter).toEqual({
            thresholdDb: -1.5, kneeDb: 0, ratio: 20, attackSec: 0.002, releaseSec: 0.08,
        });
    });

    it('has conservative de-esser and exciter parameters', () => {
        const { deesser, exciter } = VOCAL_CHAIN_PARAMS;
        expect(deesser.splitHz).toBeGreaterThan(5000);
        expect(deesser.thresholdDb).toBeLessThan(0);
        expect(deesser.ratio).toBeGreaterThan(1);
        expect(deesser.attackSec).toBeLessThan(deesser.releaseSec);
        expect(exciter.splitHz).toBeGreaterThan(3000);
        expect(exciter.mix).toBeGreaterThan(0);
        expect(exciter.mix).toBeLessThanOrEqual(0.2);
        expect(exciter.curvePoints).toBeGreaterThanOrEqual(256);
    });
});

describe('makeExciterCurve', () => {
    it('is monotonic, bounded to ±1, and symmetric', () => {
        const curve = makeExciterCurve(1024, 2);
        expect(curve.length).toBe(1024);
        expect(curve[0]).toBeCloseTo(-1, 4);
        expect(curve[curve.length - 1]).toBeCloseTo(1, 4);
        expect(curve[curve.length / 2 - 1]).toBeCloseTo(0, 2);
        for (let i = 1; i < curve.length; i += 1) {
            expect(curve[i]).toBeGreaterThanOrEqual(curve[i - 1]);
            expect(Math.abs(curve[i])).toBeLessThanOrEqual(1.001);
        }
    });
});
