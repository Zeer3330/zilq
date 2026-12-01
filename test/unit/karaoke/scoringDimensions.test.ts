import { describe, expect, it } from 'vitest';

import { breathScore, dynamicsScore, SCORE_WEIGHTS, scoreWindow, vibratoScore, type PitchPoint } from '../../../src/karaoke/scoring';

// test/unit/karaoke/scoringDimensions.test.ts
// P2-7 的维度特征：气息看长音能量稳不稳，颤音看 5 Hz 附近的音高振荡，动态看能量跨度。

const runOf = (
    from: number,
    duration: number,
    valueAt: (timeSec: number) => { midi: number; energy?: number },
): PitchPoint[] => {
    const points: PitchPoint[] = [];
    for (let timeSec = from; timeSec < from + duration; timeSec += 0.02) {
        const value = valueAt(timeSec);
        points.push({ t: Number(timeSec.toFixed(3)), midi: value.midi, clarity: 0.9, energy: value.energy });
    }
    return points;
};

describe('气息', () => {
    it('长音能量稳 → 高分；能量起伏大 → 低分', () => {
        const steady = runOf(0, 1.2, () => ({ midi: 60, energy: 0.2 }));
        let toggle = false;
        const shaky = runOf(0, 1.2, (timeSec) => {
            toggle = !toggle;
            return { midi: 60, energy: timeSec > 0.4 && toggle ? 0.5 : 0.08 };
        });
        expect(breathScore(steady)).toBeGreaterThan(breathScore(shaky));
        expect(breathScore(steady)).toBeGreaterThan(0.8);
    });

    it('没有长音或没有能量时不给分', () => {
        expect(breathScore([])).toBe(0);
        expect(breathScore(runOf(0, 0.3, () => ({ midi: 60, energy: 0.2 })))).toBe(0);
        expect(breathScore(runOf(0, 1, () => ({ midi: 60 })))).toBe(0);
    });
});

describe('颤音', () => {
    it('5 Hz、±50 音分的振荡得分高于平直长音', () => {
        const flat = runOf(0, 1.2, () => ({ midi: 60 }));
        const vibrato = runOf(0, 1.2, timeSec => ({ midi: 60 + Math.sin(2 * Math.PI * 5 * timeSec) * 0.5 }));
        expect(vibratoScore(vibrato)).toBeGreaterThan(0.7);
        expect(vibratoScore(flat)).toBeLessThan(0.3);
    });

    it('太短的段不参与判断', () => {
        const short = runOf(0, 0.3, timeSec => ({ midi: 60 + Math.sin(2 * Math.PI * 5 * timeSec) * 0.5 }));
        expect(vibratoScore(short)).toBe(0);
    });
});

describe('动态', () => {
    it('10–90 分位能量差在 6–18 dB 时满分，几乎不变时扣分', () => {
        const rows: PitchPoint[] = [];
        for (let i = 0; i < 40; i += 1) {
            rows.push({ t: i * 0.05, midi: 60, clarity: 0.9, energy: i % 2 === 0 ? 0.06 : 0.4 });
        }
        expect(dynamicsScore(rows)).toBe(1);
        const flat = rows.map(row => ({ ...row, energy: 0.2 }));
        expect(dynamicsScore(flat)).toBeLessThan(1);
    });
});

describe('总分', () => {
    it('权重覆盖五个维度且加起来是 1', () => {
        const sum = Object.values(SCORE_WEIGHTS).reduce((acc, value) => acc + value, 0);
        expect(sum).toBeCloseTo(1, 6);
    });

    it('静音仍然 0 分（新维度不白送分）', () => {
        const notes = [{ start: 0, end: 1, midi: 60 }];
        const score = scoreWindow([], notes, 0, 1);
        expect(score.score).toBe(0);
        expect(score.breath).toBe(0);
        expect(score.technique).toBe(0);
    });

    it('同一段唱准的窗口，总分不超过 100', () => {
        const notes = [{ start: 0, end: 1, midi: 60 }];
        const points = runOf(0, 1, () => ({ midi: 60, energy: 0.2 }));
        const score = scoreWindow(points, notes, 0, 1);
        expect(score.score).toBeLessThanOrEqual(100);
        expect(score.pitch).toBeGreaterThan(0.9);
        expect(score.breath).toBeGreaterThan(0.8);
    });
});
