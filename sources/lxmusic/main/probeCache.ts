import type { ProbeCell } from './probeTypes.ts';

// sources/lxmusic/main/probeCache.ts
// 探测用的两类「跨启动记忆」，落盘格式 + 纯函数，方便单测；读写时机在 index.ts。
//   1. 诊断能力：search / lyric 能不能用是脚本的固有属性（跟歌、跟时间无关），
//      按 scriptId + 平台缓存，用脚本内容哈希失效——脚本一改就重新探，没改就直接回填，
//      只实调决胜的 byId，把每轮请求数从 3×组合数降到 1×组合数。
//   2. 慢脚本名单：连续超时 N 次的脚本排到最后、超时缩短，别每次冷启动都白等它 4 秒。
// 不碰 storage / 网络：这里只做验证、裁剪、摊平。

/** 模组 storage 里的键（跟 audioCache、脚本库那几个键分开）。 */
export const PROBE_CACHE_KEY = 'probeCache';
/** 磁盘格式版本，结构变了整体作废。 */
export const PROBE_CACHE_VERSION = 1;

/** 诊断缓存的有效期：脚本固有能力，但太旧的数据不可信，一周后重探。 */
export const DIAGNOSTIC_TTL_MS = 7 * 24 * 60 * 60 * 1000;
/** 慢脚本名单的有效期：一天后重判，给脚本修好的机会。 */
export const SLOW_SCRIPT_TTL_MS = 24 * 60 * 60 * 1000;
/** 连续超时多少次算「慢脚本」。 */
export const SLOW_STREAK_THRESHOLD = 2;
/** 最多记多少个诊断条目 / 慢脚本，别让磁盘无限涨。 */
export const MAX_DIAGNOSTICS = 256;
export const MAX_SLOW_SCRIPTS = 32;

export interface FlatDiagnostic {
    scriptId: string;
    platform: string;
    /** 探测时脚本原文的哈希；内容变了就作废。 */
    hash: string;
    search: ProbeCell;
    lyric: ProbeCell;
    at: number;
}

export interface FlatSlowScript {
    scriptId: string;
    streak: number;
    at: number;
}

export interface PersistedProbeCache {
    version: number;
    diagnostics: FlatDiagnostic[];
    slowScripts: FlatSlowScript[];
}

export interface ProbeCacheShape {
    diagnostics: Map<string, FlatDiagnostic>;
    slowScripts: Map<string, FlatSlowScript>;
}

/** 诊断缓存的键：脚本 id + 平台。 */
export const diagnosticKey = (scriptId: string, platform: string): string => `${scriptId}|${platform}`;

/**
 * 脚本原文的内容哈希（FNV-1a 32 位，纯字符串运算）：脚本一改，缓存的诊断能力就作废。
 * 只用来判断「内容变没变」，碰撞概率可接受；不依赖 node:crypto，便于单测。
 */
export const hashScriptCode = (code: string): string => {
    let hash = 0x811c9dc5;
    for (let i = 0; i < code.length; i++) {
        hash ^= code.charCodeAt(i);
        hash = Math.imul(hash, 0x01000193) >>> 0;
    }
    return hash.toString(36);
};

export const emptyProbeCache = (): ProbeCacheShape => ({
    diagnostics: new Map(),
    slowScripts: new Map(),
});

const isText = (value: unknown): value is string => typeof value === 'string' && value.length > 0;
const isCell = (value: unknown): value is ProbeCell => {
    if (!value || typeof value !== 'object') return false;
    const cell = value as Partial<ProbeCell>;
    return typeof cell.ok === 'boolean' && typeof cell.note === 'string';
};

/** 摊平成可 JSON 化的数组：过期的、超容量的都丢掉，只留下次能直接用的。 */
export const serializeProbeCache = (
    diagnostics: Map<string, FlatDiagnostic>,
    slowScripts: Map<string, FlatSlowScript>,
    now: number,
): PersistedProbeCache => {
    const liveDiagnostics = [...diagnostics.values()]
        .filter(entry => now - entry.at <= DIAGNOSTIC_TTL_MS && isText(entry.hash) && isCell(entry.search) && isCell(entry.lyric))
        .sort((a, b) => b.at - a.at)
        .slice(0, MAX_DIAGNOSTICS);
    const liveSlow = [...slowScripts.values()]
        .filter(entry => entry.streak >= SLOW_STREAK_THRESHOLD && now - entry.at <= SLOW_SCRIPT_TTL_MS)
        .sort((a, b) => b.streak - a.streak)
        .slice(0, MAX_SLOW_SCRIPTS);
    return { version: PROBE_CACHE_VERSION, diagnostics: liveDiagnostics, slowScripts: liveSlow };
};

/**
 * 从磁盘还原：一律当不可信输入，字段逐个验、过期丢、坏数据不会让整块缓存失效。
 * isScriptKnown 用来丢掉已删除脚本的记录；诊断条目本身不要求启用态（探测连停用脚本也探）。
 */
export const deserializeProbeCache = (
    raw: unknown,
    options: { now: number; isScriptKnown: (scriptId: string) => boolean },
): ProbeCacheShape => {
    const out = emptyProbeCache();
    if (!raw || typeof raw !== 'object') return out;
    const data = raw as Partial<PersistedProbeCache>;
    if (data.version !== PROBE_CACHE_VERSION) return out;

    if (Array.isArray(data.diagnostics)) {
        for (const row of data.diagnostics.slice(0, MAX_DIAGNOSTICS * 2)) {
            if (!row || typeof row !== 'object') continue;
            const { scriptId, platform, hash, search, lyric, at } = row as Partial<FlatDiagnostic>;
            if (!isText(scriptId) || !isText(platform) || !isText(hash) || typeof at !== 'number'
                || options.now - at > DIAGNOSTIC_TTL_MS || !options.isScriptKnown(scriptId)
                || !isCell(search) || !isCell(lyric)) continue;
            out.diagnostics.set(diagnosticKey(scriptId, platform), { scriptId, platform, hash, search, lyric, at });
            if (out.diagnostics.size >= MAX_DIAGNOSTICS) break;
        }
    }

    if (Array.isArray(data.slowScripts)) {
        for (const row of data.slowScripts.slice(0, MAX_SLOW_SCRIPTS * 2)) {
            if (!row || typeof row !== 'object') continue;
            const { scriptId, streak, at } = row as Partial<FlatSlowScript>;
            if (!isText(scriptId) || typeof at !== 'number' || options.now - at > SLOW_SCRIPT_TTL_MS
                || typeof streak !== 'number' || !Number.isFinite(streak) || streak < SLOW_STREAK_THRESHOLD
                || !options.isScriptKnown(scriptId)) continue;
            out.slowScripts.set(scriptId, { scriptId, streak: Math.floor(streak), at });
            if (out.slowScripts.size >= MAX_SLOW_SCRIPTS) break;
        }
    }
    return out;
};
