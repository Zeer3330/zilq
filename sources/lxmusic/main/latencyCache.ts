import type { LatencyEntry } from './probeRanking.ts';

// sources/lxmusic/main/latencyCache.ts
// 启动时按平台实测的取链延迟落盘。只存脚本 id/原文哈希/耗时，不存地址、不存凭据。

export const LATENCY_CACHE_KEY = 'probeLatencyCache';
const TTL_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_ENTRIES = 1000;

export interface LatencySnapshot {
    version: 1;
    at: number;
    entries: LatencyEntry[];
}

export const serializeLatency = (entries: Map<string, LatencyEntry>, now: number): LatencySnapshot => ({
    version: 1,
    at: now,
    entries: [...entries.values()].slice(-MAX_ENTRIES),
});

/** 读回延迟表：删掉的脚本、过期的、字段不对的都丢掉，不让坏记录影响优选池。 */
export const deserializeLatency = (
    raw: unknown,
    options: { now: number; isScriptKnown: (id: string) => boolean; hashOf: (id: string) => string },
): Map<string, LatencyEntry> => {
    const result = new Map<string, LatencyEntry>();
    if (!raw || typeof raw !== 'object') return result;
    const snapshot = raw as Partial<LatencySnapshot>;
    if (snapshot.version !== 1 || !Array.isArray(snapshot.entries)) return result;
    if (typeof snapshot.at !== 'number' || options.now - snapshot.at > TTL_MS) return result;
    for (const rawEntry of snapshot.entries as unknown[]) {
        const entry = rawEntry as Partial<LatencyEntry> | null;
        if (!entry) continue;
        if (typeof entry.scriptId !== 'string' || typeof entry.platform !== 'string') continue;
        if (typeof entry.hash !== 'string' || typeof entry.at !== 'number') continue;
        if (!options.isScriptKnown(entry.scriptId) || options.hashOf(entry.scriptId) !== entry.hash) continue;
        if (entry.ms !== null && (typeof entry.ms !== 'number' || !Number.isFinite(entry.ms) || entry.ms < 0)) continue;
        if (typeof entry.ok !== 'boolean') continue;
        result.set(`${entry.platform}|${entry.scriptId}`, {
            scriptId: entry.scriptId, platform: entry.platform, hash: entry.hash,
            at: entry.at, ms: entry.ms, ok: entry.ok,
        });
    }
    return result;
};
