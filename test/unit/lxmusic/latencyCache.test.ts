import { describe, expect, it } from 'vitest';
import { deserializeLatency, serializeLatency, type LatencySnapshot } from '../../../sources/lxmusic/main/latencyCache';
import type { LatencyEntry } from '../../../sources/lxmusic/main/probeRanking';

const entry = (scriptId: string, ms: number | null, hash = 'h1'): LatencyEntry => ({
    scriptId, platform: 'kg', ms, hash, at: 100, ok: ms !== null,
});

describe('latency cache', () => {
    it('round-trips measured and timed-out entries', () => {
        const saved = serializeLatency(new Map([['kg|a', entry('a', 320)], ['kg|b', entry('b', null)]]), 500);
        const restored = deserializeLatency(saved, {
            now: 1000,
            isScriptKnown: id => id === 'a' || id === 'b',
            hashOf: () => 'h1',
        });
        expect(restored.get('kg|a')?.ms).toBe(320);
        expect(restored.get('kg|b')?.ms).toBeNull();
    });

    it('drops stale, removed and changed scripts', () => {
        const raw: LatencySnapshot = {
            version: 1, at: 1000,
            entries: [entry('gone', 100), entry('changed', 200, 'old'), entry('fresh', 300)],
        };
        const restored = deserializeLatency(raw, {
            now: 2000,
            isScriptKnown: id => id !== 'gone',
            hashOf: id => id === 'changed' ? 'new' : 'h1',
        });
        expect([...restored.keys()]).toEqual(['kg|fresh']);
    });

    it('ignores an expired snapshot', () => {
        const raw: LatencySnapshot = { version: 1, at: 1, entries: [entry('a', 100)] };
        expect(deserializeLatency(raw, { now: Date.now(), isScriptKnown: () => true, hashOf: () => 'h1' }).size).toBe(0);
    });
});
