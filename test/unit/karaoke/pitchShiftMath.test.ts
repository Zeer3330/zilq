import { describe, expect, it } from 'vitest';

import {
    advanceGrain,
    combineGrains,
    grainEnvelope,
    pitchRatioOf,
} from '../../../src/services/stemMixer/pitchShiftMath';

// test/unit/karaoke/pitchShiftMath.test.ts
// 升降调的纯数学：半音比、颗粒 age 回绕、等功率交叉淡化。worklet 内联同款公式，这里守住它。

describe('pitchRatioOf', () => {
    it('doubles frequency per octave and is unity at key 0', () => {
        expect(pitchRatioOf(0)).toBe(1);
        expect(pitchRatioOf(12)).toBeCloseTo(2, 6);
        expect(pitchRatioOf(-12)).toBeCloseTo(0.5, 6);
        expect(pitchRatioOf(5)).toBeCloseTo(Math.pow(2, 5 / 12), 6);
    });
});

describe('grainEnvelope', () => {
    it('is equal-power at every age', () => {
        for (const age of [0, 10, 25, 50, 75, 99]) {
            const env = grainEnvelope(age, 100);
            expect(env.w1 * env.w1 + env.w2 * env.w2).toBeCloseTo(1, 6);
        }
    });

    it('crossfades from tap 1 to tap 2 across the window', () => {
        expect(grainEnvelope(0, 100).w1).toBeCloseTo(0, 6);
        expect(grainEnvelope(50, 100).w1).toBeCloseTo(1, 6);
        expect(grainEnvelope(100, 100).w1).toBeCloseTo(0, 6);
    });
});

describe('advanceGrain', () => {
    it('advances by ratio and wraps at the window', () => {
        expect(advanceGrain(10, 1.5, 100)).toEqual({ age: 11.5, wrapped: false });
        const wrapped = advanceGrain(99, 2, 100);
        expect(wrapped.wrapped).toBe(true);
        expect(wrapped.age).toBeCloseTo(1, 6);
    });
});

describe('combineGrains', () => {
    it('hands over from tap 2 to tap 1 and back', () => {
        expect(combineGrains(1, -1, grainEnvelope(0, 100))).toBeCloseTo(-1, 5);
        expect(combineGrains(1, -1, grainEnvelope(50, 100))).toBeCloseTo(1, 5);
        expect(combineGrains(1, -1, grainEnvelope(100, 100))).toBeCloseTo(-1, 5);
    });
});
