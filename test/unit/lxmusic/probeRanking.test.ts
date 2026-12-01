import { describe, expect, it } from 'vitest';
import {
    computePools,
    fallbackCandidates,
    latencyKey,
    poolCandidates,
    pooledScriptIds,
    type LatencyEntry,
} from '../../../sources/lxmusic/main/probeRanking';

// 两轮取链：第一轮只用优选池；池里全失败后，第二轮才用「探测确认可用但没进前六」的脚本。
// 超时、无地址、没测过/原文变了的脚本都不参加这两轮。

const entry = (platform: string, scriptId: string, ms: number | null, hash = 'h1'): LatencyEntry => ({
    platform, scriptId, ms, hash, ok: ms !== null, at: 1,
});

describe('computePools', () => {
    it('keeps the fastest working scripts per platform and drops timeouts', () => {
        const pools = computePools([
            entry('kg', 'slow', 900), entry('kg', 'fast', 120), entry('kg', 'timeout', null),
            entry('tx', 'only', 300),
        ], 2);

        expect(pools.kg).toEqual(['fast', 'slow']);
        expect(pools.tx).toEqual(['only']);
        expect(pools.wy).toBeUndefined();
    });

    it('does not keep stale hashes before a probe has confirmed them', () => {
        const pools = computePools([entry('kg', 'old', 100, 'old-hash'), entry('kg', 'new', 200, 'new-hash')], 2, new Map([['old', 'new-hash']]));
        expect(pools.kg).toEqual(['new']);
    });
});

describe('poolCandidates', () => {
    it('returns only preferred scripts, never unmeasured ones', () => {
        const pools = { kg: ['fast', 'slow'] };
        expect(poolCandidates(['fast', 'slow', 'new'], 'kg', pools)).toEqual(['fast', 'slow']);
    });

    it('falls back to every enabled script when no pool has been measured yet', () => {
        expect(poolCandidates(['a', 'b'], 'wy', {})).toEqual(['a', 'b']);
    });
});

describe('fallbackCandidates', () => {
    it('takes confirmed-working scripts outside the pool, in latency order', () => {
        const pools = { kg: ['fast'] };
        const entries = new Map([
            [latencyKey('kg', 'fast'), entry('kg', 'fast', 100)],
            [latencyKey('kg', 'backup2'), entry('kg', 'backup2', 800)],
            [latencyKey('kg', 'backup1'), entry('kg', 'backup1', 500)],
            [latencyKey('kg', 'timeout'), entry('kg', 'timeout', null)],
        ]);
        expect(fallbackCandidates(['fast', 'backup2', 'backup1', 'timeout', 'new'], 'kg', pools, entries))
            .toEqual(['backup1', 'backup2']);
    });

    it('has no candidates when nothing outside the pool was confirmed', () => {
        const pools = { kg: ['fast'] };
        expect(fallbackCandidates(['fast', 'new'], 'kg', pools, new Map())).toEqual([]);
    });
});

describe('pooledScriptIds', () => {
    it('keeps only scripts that appear in at least one platform pool', () => {
        expect([...pooledScriptIds({ kg: ['a', 'b'], tx: ['b'], wy: [] })]).toEqual(['a', 'b']);
    });
});
