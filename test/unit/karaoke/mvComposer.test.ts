import { describe, expect, it } from 'vitest';

import { mvLayoutOf, mvLineAt } from '../../../src/karaoke/mv/mvComposer';
import type { Line } from '../../../src/types';

// test/unit/karaoke/mvComposer.test.ts
// MV 的纯逻辑：版面按比例算、歌词按时间取当前句（二分查找），间奏时不显示上一句。

const lineOf = (start: number, end: number, text: string): Line => ({
    words: [{ text, startTime: start, endTime: end }],
    startTime: start,
    endTime: end,
    fullText: text,
});

const LINES = [lineOf(0, 2, 'a'), lineOf(3.2, 4.5, 'b'), lineOf(5, 7, 'c')];

describe('MV 版面', () => {
    it('16:9 的版面比例固定：封面在上、标题/歌词/进度依次往下', () => {
        const layout = mvLayoutOf(1280, 720);
        expect(layout.coverHeight).toBeCloseTo(720 * 0.62, 0);
        expect(layout.titleY).toBeGreaterThan(layout.coverHeight);
        expect(layout.lyricY).toBeGreaterThan(layout.titleY);
        expect(layout.progressY).toBeGreaterThan(layout.lyricY);
        expect(layout.progressY).toBeLessThan(720);
    });
});

describe('当前这句', () => {
    it('落在区间里取那一句', () => {
        expect(mvLineAt(LINES, 1)?.fullText).toBe('a');
        expect(mvLineAt(LINES, 3.4)?.fullText).toBe('b');
        expect(mvLineAt(LINES, 6.9)?.fullText).toBe('c');
    });

    it('间奏（超过句尾 0.6 秒）不显示上一句', () => {
        expect(mvLineAt(LINES, 2.4)?.fullText).toBe('a');
        expect(mvLineAt(LINES, 2.9)).toBeNull();
        expect(mvLineAt(LINES, 8)).toBeNull();
    });

    it('开头之前没有歌词', () => {
        expect(mvLineAt([lineOf(3, 4, 'x')], 1)).toBeNull();
        expect(mvLineAt([], 1)).toBeNull();
    });
});
