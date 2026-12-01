import { describe, expect, it, vi } from 'vitest';

import { firstCharStartOf, lyricIndexAt, seekKaraokeToLyric } from '../../../src/karaoke/seekToLyric';
import type { Line } from '../../../src/types';

const lineOf = (start: number, end: number, text = '一句'): Line => ({
    words: [{ text, startTime: start, endTime: end }],
    startTime: start,
    endTime: end,
    fullText: text,
});

describe('K 歌点歌词跳转', () => {
    it('起唱点取第一个字的时间，不是整行结构时间', () => {
        const line: Line = { ...lineOf(0, 2), words: [{ text: '字', startTime: 1.25, endTime: 1.6 }] };
        expect(firstCharStartOf(line)).toBeCloseTo(1.25);
    });

    it('从首字前 3 秒开始，并把已算准的媒体时间交给调用方', () => {
        const onSeek = vi.fn();
        const lines = [lineOf(10, 12)];
        const target = seekKaraokeToLyric(lines, 0, onSeek);
        expect(target).toBeCloseTo(7);
        expect(onSeek).toHaveBeenCalledWith(7);
    });

    it('时间落在行内时认出该行', () => {
        const lines = [lineOf(0, 2), lineOf(10, 12)];
        expect(lyricIndexAt(lines, 11)).toBe(1);
    });
});
