import type { LxQuality } from './scripts.ts';

// sources/lxmusic/main/cacheStore.ts
// 音质能力表和已验证载体的「落盘格式」。这两张表在内存里是 Map<歌, Map<脚本/档, 值>>，JSON 序列化不了，
// 这里只做纯数据的摊平/还原、过期与容量裁剪、以及恢复时的二次校验。
// 不碰 storage、不碰网络：读写时机、URL 出口判定都在 index.ts 里，这样这一层能单独测。

/** 磁盘格式的版本；以后结构变了靠它整体作废，不去猜旧字段。 */
export const CACHE_VERSION = 1;
/** 模组 storage 里的键（跟脚本库那几个键分开）。 */
export const CACHE_KEY = 'audioCache';

export interface FlatCapability {
    songKey: string;
    scriptId: string;
    qualities: LxQuality[];
    at: number;
}

export interface FlatCarrier {
    songKey: string;
    quality: LxQuality;
    url: string;
    scriptId: string;
    scriptName: string;
    at: number;
}

export interface PersistedCache {
    version: number;
    capabilities: FlatCapability[];
    carriers: FlatCarrier[];
}

export interface CacheStoreShape {
    get<T = unknown>(key: string): Promise<T | undefined>;
    set(key: string, value: unknown): Promise<void>;
}

const isQuality = (value: unknown): value is LxQuality => (
    value === '128k' || value === '320k' || value === 'flac' || value === 'flac24bit'
);

const isText = (value: unknown): value is string => typeof value === 'string' && value.length > 0;

/**
 * 把内存里的两张表摊平成可 JSON 化的数组。
 * - 过期的、脚本已不在启用表里的都不写：落盘的是「下次启动还能直接拿来用」的那部分。
 * - 每首歌、每条记录都按 at 排，超过上限丢最旧的，不让磁盘上的缓存无限涨。
 */
export const serializeCache = <C, R extends { at: number; url: string; scriptId: string; scriptName: string }>(
    capabilities: Map<string, Map<string, { qualities: Set<LxQuality>; at: number }>>,
    carriers: Map<string, Map<LxQuality, R>>,
    now: number,
    capabilityTtlMs: number,
    carrierTtlMs: number,
    enabledScriptIds: ReadonlySet<string>,
    maxSongs: number,
): PersistedCache => {
    const flatCaps: FlatCapability[] = [];
    for (const [songKey, byScript] of capabilities) {
        for (const [scriptId, entry] of byScript) {
            if (now - entry.at > capabilityTtlMs || !enabledScriptIds.has(scriptId) || entry.qualities.size === 0) continue;
            flatCaps.push({ songKey, scriptId, qualities: [...entry.qualities], at: entry.at });
        }
    }
    flatCaps.sort((a, b) => b.at - a.at);
    const cappedCaps = flatCaps.slice(0, maxSongs);

    const flatCarriers: FlatCarrier[] = [];
    for (const [songKey, byQuality] of carriers) {
        for (const [quality, carrier] of byQuality) {
            if (now - carrier.at > carrierTtlMs || !enabledScriptIds.has(carrier.scriptId) || !isQuality(quality)) continue;
            flatCarriers.push({
                songKey, quality, url: carrier.url, scriptId: carrier.scriptId, scriptName: carrier.scriptName, at: carrier.at,
            });
        }
    }
    flatCarriers.sort((a, b) => b.at - a.at);
    const cappedCarriers = flatCarriers.slice(0, maxSongs);

    return { version: CACHE_VERSION, capabilities: cappedCaps, carriers: cappedCarriers };
};

export interface RestoreOptions {
    now: number;
    capabilityTtlMs: number;
    carrierTtlMs: number;
    /** 脚本还在、且仍是启用态才认它的记录。 */
    isScriptEnabled: (scriptId: string) => boolean;
    /** 磁盘上的地址不可信：格式、协议、内网出口都要重新过一遍。 */
    isCarrierUrlAllowed: (url: string, scriptId: string) => boolean;
    maxSongs: number;
}

/**
 * 从磁盘恢复的载体标记为未验证：它上次能用不代表这次还能用（中转地址会过期），签发前要重探一次。
 * 本次运行里刚探测过的载体是已验证的，切档直接签发。
 */
export interface RestoredCarrier {
    url: string;
    scriptId: string;
    scriptName: string;
    at: number;
    verified: boolean;
}

/** 空结果，恢复失败/版本不对/数据损坏都用这个。 */
export const emptyCaches = () => ({
    capabilities: new Map<string, Map<string, { qualities: Set<LxQuality>; at: number }>>(),
    carriers: new Map<string, Map<LxQuality, RestoredCarrier>>(),
});

/**
 * 从磁盘数据还原两张表。磁盘上的东西一律当不可信输入：字段逐个验、过期丢、脚本停用的丢、
 * 地址再过一次出口判定。坏数据不会让整个恢复失败，只是少几条缓存。
 */
export const deserializeCache = (raw: unknown, options: RestoreOptions): ReturnType<typeof emptyCaches> => {
    const out = emptyCaches();
    if (!raw || typeof raw !== 'object') return out;
    const data = raw as Partial<PersistedCache>;
    if (data.version !== CACHE_VERSION) return out;

    if (Array.isArray(data.capabilities)) {
        for (const row of data.capabilities.slice(0, options.maxSongs * 4)) {
            if (!row || typeof row !== 'object') continue;
            const { songKey, scriptId, qualities, at } = row as Partial<FlatCapability>;
            if (!isText(songKey) || !isText(scriptId) || typeof at !== 'number'
                || options.now - at > options.capabilityTtlMs || !options.isScriptEnabled(scriptId)
                || !Array.isArray(qualities)) continue;
            const kept = qualities.filter(isQuality);
            if (kept.length === 0) continue;
            let byScript = out.capabilities.get(songKey);
            if (!byScript) { byScript = new Map(); out.capabilities.set(songKey, byScript); }
            byScript.set(scriptId, { qualities: new Set(kept), at });
            if (out.capabilities.size >= options.maxSongs) break;
        }
    }

    if (Array.isArray(data.carriers)) {
        for (const row of data.carriers.slice(0, options.maxSongs * 4)) {
            if (!row || typeof row !== 'object') continue;
            const { songKey, quality, url, scriptId, scriptName, at } = row as Partial<FlatCarrier>;
            if (!isText(songKey) || !isQuality(quality) || !isText(url) || !isText(scriptId) || typeof at !== 'number'
                || options.now - at > options.carrierTtlMs || !options.isScriptEnabled(scriptId)
                || !options.isCarrierUrlAllowed(url, scriptId)) continue;
            let byQuality = out.carriers.get(songKey);
            if (!byQuality) { byQuality = new Map(); out.carriers.set(songKey, byQuality); }
            byQuality.set(quality, { url, scriptId, scriptName: isText(scriptName) ? scriptName : '', at, verified: false });
            if (out.carriers.size >= options.maxSongs) break;
        }
    }
    return out;
};
