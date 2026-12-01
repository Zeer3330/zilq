import { describe, expect, it } from 'vitest';

// test/unit/karaoke/cue.test.ts
// 起唱提示只看引导音准图：这一行第一个音和上一句尾音隔了多久。
// 间隔超过 10 秒才提示，提示本身是起唱前 3 秒的 3 / 2 / 1。

import { cueAt, cuePointsOf, isSectionStart, sectionStartsOf, type CuePoints } from '../../../src/karaoke/cue';
import { INTERLUDE_FULL_TEXT } from '../../../src/utils/lyrics/parserCore';
import type { GuideNote } from '../../../src/karaoke/pitch';
import type { Line } from '../../../src/types';

const lineOf = (start: number, end: number, text = '一句歌词'): Line => ({
    words: [{ text, startTime: start, endTime: end }],
    startTime: start,
    endTime: end,
    fullText: text,
});

const noteOf = (start: number, end: number, line: number, midi = 60): GuideNote => ({
    start,
    end,
    midi,
    line,
    source: 'voice',
});

const cueOf = (points: CuePoints, timeSec: number, onlyIndex?: number) =>
    cueAt(points, timeSec, onlyIndex);

describe('提示行的判定（引导音间隔）', () => {
    it('首句之前的前奏超过 10 秒时提示', () => {
        const lines = [lineOf(0, 1, '歌名'), lineOf(13, 15)];
        const points = cuePointsOf(lines, [noteOf(13, 15, 1)]);
        expect(points.starts).toEqual([{ lineIndex: 1, noteStart: 13 }]);
        expect(points.noteStartByLine.get(1)).toBe(13);
    });

    it('首句紧跟着开头唱（前奏不足 10 秒）不提示', () => {
        const lines = [lineOf(0, 1, '歌名'), lineOf(8, 10)];
        expect(cuePointsOf(lines, [noteOf(8, 10, 1)]).starts).toEqual([]);
    });

    it('正常句间换气不提示（截图里的 0.8 s / 1.7 s 间隔）', () => {
        const lines = [lineOf(0, 0.02, '1985 - 王赫野'), lineOf(0.82, 4.75), lineOf(6.47, 10.83)];
        const points = cuePointsOf(lines, [noteOf(0.82, 4.75, 1), noteOf(6.47, 10.83, 2)]);
        expect(points.starts).toEqual([]);
    });

    it('间隔要超过 10 秒：正好 10 秒不提示', () => {
        const lines = [lineOf(0, 2), lineOf(12, 14)];
        expect(cuePointsOf(lines, [noteOf(0, 2, 0), noteOf(12, 14, 1)]).starts).toEqual([]);
    });

    it('间奏之后间隔 12 秒，下一句提示', () => {
        const lines = [lineOf(0, 2), lineOf(14, 16)];
        const points = cuePointsOf(lines, [noteOf(0, 2, 0), noteOf(14, 16, 1)]);
        expect(points.starts).toEqual([{ lineIndex: 1, noteStart: 14 }]);
    });

    it('这一句没有引导音就不提示，哪怕间隔很长', () => {
        const lines = [lineOf(0, 2), lineOf(30, 32)];
        const points = cuePointsOf(lines, [noteOf(0, 2, 0)]);
        expect(points.starts).toEqual([]);
        expect(points.noteStartByLine.has(1)).toBe(false);
    });

    it('隔着没有音准的间奏行时，算到再往前最近一个尾音', () => {
        const lines = [lineOf(0, 2), lineOf(2, 14, '......'), lineOf(14, 16)];
        const points = cuePointsOf(lines, [noteOf(0, 2, 0), noteOf(14, 16, 2)]);
        expect(points.starts).toEqual([{ lineIndex: 2, noteStart: 14 }]);
    });

    it('间奏行里有残留人声也不算提示点，且不吃掉下一句的间隔', () => {
        const lines = [lineOf(0, 2), lineOf(2, 14, '......'), lineOf(14, 16)];
        const points = cuePointsOf(lines, [
            noteOf(0, 2, 0),
            noteOf(13.8, 14, 1),
            noteOf(14, 16, 2),
        ]);
        // 间奏行自己不成提示点，但不更新「上一句尾音」，下一句仍按 2 s 算到 14 s。
        expect(points.starts).toEqual([{ lineIndex: 2, noteStart: 14 }]);
        expect(points.noteStartByLine.has(1)).toBe(false);
    });

    it('整首没有引导音准时不提示（不再按歌词时间兜底）', () => {
        const lines = [lineOf(0, 2), lineOf(30, 32)];
        const points = cuePointsOf(lines, []);
        expect(points.starts).toEqual([]);
        expect(cueOf(points, 27.5, 1)).toBeNull();
    });
});

describe('此刻该提示哪一句', () => {
    // 第 2 句从 14 s 起唱，与上一句尾音隔 12 s：提示窗口是起唱前 3 秒。
    const lines = [lineOf(0, 2), lineOf(14, 16)];
    const points = cuePointsOf(lines, [noteOf(0, 2, 0), noteOf(14, 16, 1)]);

    it('只在起唱前 3 秒内出现，并按秒从 3 倒数到 1', () => {
        expect(cueOf(points, 10.9)).toBeNull();
        expect(cueOf(points, 11.2)).toEqual({ lineIndex: 1, secondsLeft: 3 });
        expect(cueOf(points, 12.2)).toEqual({ lineIndex: 1, secondsLeft: 2 });
        expect(cueOf(points, 13.5)).toEqual({ lineIndex: 1, secondsLeft: 1 });
        expect(cueOf(points, 14.1)).toBeNull();
    });

    it('容差边缘也只出 3，不会冒出 4', () => {
        expect(cueOf(points, 14 - 3.0005)).toEqual({ lineIndex: 1, secondsLeft: 3 });
    });

    it('倒数到这一行第一个引导音，而不是歌词行的结构时间', () => {
        // 行从 22 s 开始，但第一个有音的字在 24 s：倒数要等到 24 s 前 3 秒。
        const slow = [lineOf(0, 2), lineOf(22, 28)];
        const slowPoints = cuePointsOf(slow, [noteOf(0, 2, 0), noteOf(24, 28, 1)]);
        expect(cueOf(slowPoints, 20.8)).toBeNull();
        expect(cueOf(slowPoints, 21.2)).toEqual({ lineIndex: 1, secondsLeft: 3 });
        expect(cueOf(slowPoints, 23.5)).toEqual({ lineIndex: 1, secondsLeft: 1 });
        expect(cueOf(slowPoints, 24.1)).toBeNull();
    });

    it('预览跳转的那一句强制倒数，不必是长间隔后的那一句', () => {
        const dense = [lineOf(0, 2), lineOf(3, 5)];
        const densePoints = cuePointsOf(dense, [noteOf(0, 2, 0), noteOf(3, 5, 1)]);
        expect(densePoints.starts).toEqual([]);
        expect(cueOf(densePoints, 1.2)).toBeNull();
        expect(cueOf(densePoints, 1.2, 1)).toEqual({ lineIndex: 1, secondsLeft: 2 });
    });

    it('跳句的那一句没有引导音时不提示', () => {
        const lines2 = [lineOf(0, 2), lineOf(3, 5), lineOf(20, 22)];
        const points2 = cuePointsOf(lines2, [noteOf(0, 2, 0), noteOf(20, 22, 2)]);
        expect(cueOf(points2, 1.2, 1)).toBeNull();
    });
});

// 段落编号（面板上的「段落 1/3」）仍是旧口径，和起唱提示分开；这里守住它不被误改。
describe('段落编号的判定', () => {
    it('开场第一行、间奏行、署名行都不算', () => {
        const lines = [lineOf(0, 2), lineOf(2, 4, INTERLUDE_FULL_TEXT), lineOf(20, 22), lineOf(22, 24, '作曲：某人')];
        expect(isSectionStart(lines, [], 0)).toBe(false);
        expect(isSectionStart(lines, [], 1)).toBe(false);
        expect(isSectionStart(lines, [], 3)).toBe(false);
    });

    it('间奏行之后的正文算一段的开始', () => {
        const lines = [lineOf(0, 2), lineOf(2, 4, INTERLUDE_FULL_TEXT), lineOf(20, 22)];
        expect(isSectionStart(lines, [], 2)).toBe(true);
    });

    it('正常换气（不足 2.4 s）不算新段落', () => {
        const lines = [lineOf(0, 2), lineOf(3, 5)];
        expect(isSectionStart(lines, [], 1)).toBe(false);
    });

    it('下标按时间升序', () => {
        const lines = [lineOf(0, 2), lineOf(2, 4, INTERLUDE_FULL_TEXT), lineOf(20, 22), lineOf(22, 24), lineOf(40, 42)];
        expect(sectionStartsOf(lines, [])).toEqual([2, 4]);
    });
});
