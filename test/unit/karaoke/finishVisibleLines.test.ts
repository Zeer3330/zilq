import { describe, expect, it } from 'vitest';

import type { Line } from '../../../src/types';
import { visibleLinesOf } from '../../../src/karaoke/finish/visibleLines';

// test/unit/karaoke/finishVisibleLines.test.ts
// 完成页歌词范围跟着成品时间轴走，不跟着成绩走。

const lines = [
    { startTime: 0, endTime: 4 },
    { startTime: 4, endTime: 8 },
    { startTime: 8, endTime: 12 },
    { startTime: 12, endTime: 16 },
    { startTime: 50, endTime: 54 },
] as Line[];

describe('完成页歌词范围', () => {
    it('只取录制区间内、以及跨过区间边界的句子', () => {
        expect(visibleLinesOf(lines, 3.5, 12.2)).toEqual([0, 1, 2, 3]);
    });

    it('没有成绩的行也在区间里时照常列出', () => {
        expect(visibleLinesOf(lines, 8, 16)).toEqual([1, 2, 3]);
    });

    it('区间外的句子不列', () => {
        expect(visibleLinesOf(lines, 0, 8)).not.toContain(4);
    });

    it('空区间给出空数组，非法时间不抛错', () => {
        expect(visibleLinesOf([], 0, 10)).toEqual([]);
        expect(visibleLinesOf(lines, Number.NaN, Number.NaN)).toEqual([0]);
    });
});
