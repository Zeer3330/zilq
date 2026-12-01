import { hashScriptCode } from './probeCache.ts';

// sources/lxmusic/main/failureCache.ts
// 取流侧「短期失败记忆」：把「某个脚本对某首歌出不了地址」记一小段时间，取流时直接跳过它，
// 不再为一个刚报过授权失败/探链失败/超时的脚本白等一次分级超时。
//
// 和 probeCache 的分工：
//   - probeCache.diagnostics 记的是脚本固有能力（search/lyric），一周有效，按脚本内容哈希失效；
//   - probeCache.slowScripts 记的是脚本整体慢不慢（全局，不针对歌）；
//   - 这里记的是「脚本 × 这首歌」的失败，TTL 短（分钟级），脚本内容一改也失效——脚本作者修好了就能立刻重试。
// 只落盘格式与纯函数，不碰 storage / 网络；读写时机在 index.ts。

/** 模组 storage 里的键（跟 audioCache、probeCache 分开）。 */
export const FAILURE_CACHE_KEY = 'audioFailureCache';
/** 磁盘格式版本。 */
export const FAILURE_CACHE_VERSION = 1;
/** 失败记忆的有效期：分钟级，比能力表（30 分钟）短，给脚本修好的机会。 */
export const FAILURE_TTL_MS = 3 * 60 * 1000;
/** 最多记多少条，别让磁盘无限涨。 */
export const MAX_FAILURES = 256;

export interface FlatFailure {
    /** 精确 id：platform:nativeId。 */
    songKey: string;
    scriptId: string;
    /** 脚本原文的哈希；内容变了就作废（脚本修好后立刻重试）。 */
    hash: string;
    /** 失败原因（日志/诊断用）。 */
    note: string;
    at: number;
}

export interface PersistedFailureCache {
    version: number;
    failures: FlatFailure[];
}

export interface FailureCacheShape {
    failures: Map<string, FlatFailure>;
}

/** 失败缓存的键：精确歌 id + 脚本 id。 */
export const failureKey = (songKey: string, scriptId: string): string => `${songKey}|${scriptId}`;

export const emptyFailureCache = (): FailureCacheShape => ({ failures: new Map() });

const isText = (value: unknown): value is string => typeof value === 'string' && value.length > 0;

/** 摊平成可 JSON 化的数组：过期、坏数据、超容量的都丢掉。 */
export const serializeFailureCache = (failures: Map<string, FlatFailure>, now: number): PersistedFailureCache => {
    const live = [...failures.values()]
        .filter(entry => now - entry.at <= FAILURE_TTL_MS && isText(entry.songKey) && isText(entry.scriptId) && isText(entry.hash))
        .sort((a, b) => b.at - a.at)
        .slice(0, MAX_FAILURES);
    return { version: FAILURE_CACHE_VERSION, failures: live };
};

/**
 * 从磁盘还原：一律当不可信输入，字段逐个验、过期丢、已删除/内容已变的脚本丢。
 * isScriptKnown / codeOf 用来丢掉已删除脚本、以及脚本原文改过（修好了）的失败记录。
 */
export const deserializeFailureCache = (
    raw: unknown,
    options: { now: number; isScriptKnown: (scriptId: string) => boolean; codeOf: (scriptId: string) => string | null },
): FailureCacheShape => {
    const out = emptyFailureCache();
    if (!raw || typeof raw !== 'object') return out;
    const data = raw as Partial<PersistedFailureCache>;
    if (data.version !== FAILURE_CACHE_VERSION) return out;

    if (Array.isArray(data.failures)) {
        for (const row of data.failures.slice(0, MAX_FAILURES * 2)) {
            if (!row || typeof row !== 'object') continue;
            const { songKey, scriptId, hash, note, at } = row as Partial<FlatFailure>;
            if (!isText(songKey) || !isText(scriptId) || typeof at !== 'number'
                || options.now - at > FAILURE_TTL_MS
                || !options.isScriptKnown(scriptId)
                || !isText(hash)) continue;
            const code = options.codeOf(scriptId);
            // 脚本原文改了：上次失败可能是旧版的问题，这次改写过的不作数。
            if (code === null || hashScriptCode(code) !== hash) continue;
            out.failures.set(failureKey(songKey, scriptId), {
                songKey, scriptId, hash, note: isText(note) ? note : '', at,
            });
            if (out.failures.size >= MAX_FAILURES) break;
        }
    }
    return out;
};
