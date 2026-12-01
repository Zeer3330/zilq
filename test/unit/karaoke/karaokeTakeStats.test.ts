import { describe, expect, it } from 'vitest';

import { aggregateTakeStats, formatTakeDuration } from '../../../src/karaoke/karaokeTakeStats';

describe('我的作品统计聚合', () => {
    it('空列表全为 0', () => {
        expect(aggregateTakeStats([])).toEqual({ count: 0, averageScore: 0, bestCombo: 0, totalDurationMs: 0 });
    });

    it('四项从 take 元数据算出，坏字段按 0 处理', () => {
        const stats = aggregateTakeStats([
            { score: 80, bestCombo: 5, durationMs: 60000 },
            { score: 70, bestCombo: 9, durationMs: 120000 },
            { score: 'oops', bestCombo: -1, durationMs: Number.NaN },
        ]);
        expect(stats.count).toBe(3);
        expect(stats.averageScore).toBeCloseTo(50);
        expect(stats.bestCombo).toBe(9);
        expect(stats.totalDurationMs).toBe(180000);
    });

    it('累计时长按分/小时展示', () => {
        expect(formatTakeDuration(0)).toBe('0s');
        expect(formatTakeDuration(90000)).toBe('90s');
        expect(formatTakeDuration(3600000)).toBe('1h');
        expect(formatTakeDuration(3900000)).toBe('1h 5m');
    });
});
