import { describe, expect, it } from 'vitest';
import { shouldRunAutoMatch, shouldReplaceWithMatch, type AutoMatchGate } from '../../../src/utils/lyrics/autoMatchPolicy';

// own 歌词 vs autoMatch 的通用决策，对所有音源一视同仁：
// own 是精确 id 拿到的逐字版就不再跨源搜、也不被覆盖；own 只是行级时只有逐字候选才升级。

const gate = (over: Partial<AutoMatchGate> = {}): AutoMatchGate => ({
    autoUseBestLyric: true,
    hasAuthoritativeSelection: false,
    keepsOwnWordTiming: false,
    ownIsExact: true,
    ownIsWordByWord: false,
    ...over,
});

describe('shouldRunAutoMatch', () => {
    it('runs when own is only line-by-line', () => {
        expect(shouldRunAutoMatch(gate({ ownIsWordByWord: false }))).toBe(true);
    });

    it('skips when own is exact word-by-word (all sources, not just lxmusic)', () => {
        expect(shouldRunAutoMatch(gate({ ownIsWordByWord: true }))).toBe(false);
    });

    it('does not skip when own is word-by-word but not exact', () => {
        expect(shouldRunAutoMatch(gate({ ownIsWordByWord: true, ownIsExact: false }))).toBe(true);
    });

    it('respects the user setting and an authoritative selection', () => {
        expect(shouldRunAutoMatch(gate({ autoUseBestLyric: false }))).toBe(false);
        expect(shouldRunAutoMatch(gate({ hasAuthoritativeSelection: true }))).toBe(false);
    });

    it('respects the existing keeps-own-word-timing rule', () => {
        expect(shouldRunAutoMatch(gate({ keepsOwnWordTiming: true }))).toBe(false);
    });
});

describe('shouldReplaceWithMatch', () => {
    it('always takes the match when there is no exact own lyric', () => {
        expect(shouldReplaceWithMatch({ ownIsExact: false, ownIsWordByWord: false, matchIsWordByWord: false })).toBe(true);
    });

    it('never replaces exact word-by-word own lyrics', () => {
        expect(shouldReplaceWithMatch({ ownIsExact: true, ownIsWordByWord: true, matchIsWordByWord: true })).toBe(false);
        expect(shouldReplaceWithMatch({ ownIsExact: true, ownIsWordByWord: true, matchIsWordByWord: false })).toBe(false);
    });

    it('keeps exact line-by-line own lyrics when the match is also line-by-line', () => {
        expect(shouldReplaceWithMatch({ ownIsExact: true, ownIsWordByWord: false, matchIsWordByWord: false })).toBe(false);
    });

    it('takes a word-by-word match over exact line-by-line own lyrics', () => {
        expect(shouldReplaceWithMatch({ ownIsExact: true, ownIsWordByWord: false, matchIsWordByWord: true })).toBe(true);
    });
});
