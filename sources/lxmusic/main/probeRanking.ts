// sources/lxmusic/main/probeRanking.ts
// 按平台给脚本排名：用启动时实测的取链延迟挑出最快的少数脚本。
// 取链分两轮：第一轮只问优选池；全失败后第二轮才问池外但探测确认可用的脚本。
// 超时、无地址、没测过/原文变了的脚本都不参与这两轮，等下一次启动探测再定。

export interface LatencyEntry {
    platform: string;
    scriptId: string;
    /** 实测总耗时；超时记 null。 */
    ms: number | null;
    /** 测的时候脚本的原文哈希；脚本一改就不算数。 */
    hash: string;
    at: number;
    ok: boolean;
}

export type LatencyPools = Partial<Record<string, string[]>>;

export const latencyKey = (platform: string, scriptId: string): string => `${platform}|${scriptId}`;

/** 每个平台按延迟从快到慢取前 limit 个；超时、失败的不要。 */
export const computePools = (
    entries: Iterable<LatencyEntry>,
    limit: number,
    currentHashes: ReadonlyMap<string, string> = new Map(),
): LatencyPools => {
    const byPlatform = new Map<string, LatencyEntry[]>();
    for (const entry of Array.from(entries)) {
        if (!entry.ok || entry.ms === null) continue;
        const current = currentHashes.get(entry.scriptId);
        if (current !== undefined && current !== entry.hash) continue;
        const list = byPlatform.get(entry.platform) ?? [];
        list.push(entry);
        byPlatform.set(entry.platform, list);
    }
    return Object.fromEntries([...byPlatform.entries()].map(([platform, list]) => [
        platform,
        list.sort((a, b) => (a.ms ?? Infinity) - (b.ms ?? Infinity)).slice(0, limit).map(entry => entry.scriptId),
    ]));
};

/** 第一轮：只问这个平台的优选池；池还没测出来时保持原来的顺序。 */
export const poolCandidates = (
    enabledScriptIds: readonly string[],
    platform: string,
    pools: LatencyPools,
): string[] => {
    const pool = pools[platform];
    if (!pool || pool.length === 0) return [...enabledScriptIds];
    return pool.filter(id => enabledScriptIds.includes(id));
};

/** 第二轮：池里全失败后，才问「探测确认可用、但没排进前六」的脚本，按延迟从快到慢。 */
export const fallbackCandidates = (
    enabledScriptIds: readonly string[],
    platform: string,
    pools: LatencyPools,
    entries: ReadonlyMap<string, LatencyEntry>,
): string[] => {
    const inPool = new Set(pools[platform] ?? []);
    return enabledScriptIds
        .filter(id => !inPool.has(id))
        .map(id => entries.get(latencyKey(platform, id)))
        .filter((entry): entry is LatencyEntry => Boolean(entry && entry.ok && entry.ms !== null))
        .sort((a, b) => (a.ms ?? Infinity) - (b.ms ?? Infinity))
        .map(entry => entry.scriptId);
};

/** 探测结束后只保留至少进了一个平台优选池的脚本窗口，其余关掉，避免隐藏窗口越积越多。 */
export const pooledScriptIds = (pools: LatencyPools): Set<string> => new Set(
    Object.values(pools).flat().filter((id): id is string => Boolean(id)),
);
