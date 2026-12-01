import { describe, expect, it } from 'vitest';

import { clipRangeOf } from '../../../src/karaoke/record/clipRange';

// test/unit/karaoke/clipRange.test.ts
// 默认规则：成品从开始录制到点完成；唱到哪句、底噪拖出多长都不参与裁切。

describe('成品裁剪区间', () => {
    it('直接用录音段的起止，不按最后唱到的句子截尾', () => {
        const range = clipRangeOf({ spanStart: 2.5, spanEnd: 91.3, durationSec: 265.8 });
        expect(range.start).toBe(2.5);
        expect(range.end).toBe(91.3);
    });

    it('尾部没唱的部分保留在成品里（结束点仍是点完成的时刻）', () => {
        const range = clipRangeOf({ spanStart: 0, spanEnd: 180, durationSec: 265.8 });
        expect(range.end).toBe(180);
    });

    it('结束点不越过原曲长度', () => {
        expect(clipRangeOf({ spanStart: 0, spanEnd: 300, durationSec: 265.8 }).end).toBe(265.8);
    });

    it('没有录音数据时从 0 到原曲末尾，且至少留 0.1 秒', () => {
        const range = clipRangeOf({ spanStart: 0, spanEnd: 0, durationSec: 265.8 });
        expect(range.start).toBe(0);
        expect(range.end).toBe(0.1);
    });
});
