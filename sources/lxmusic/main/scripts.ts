import type { LxScriptInfo } from './sandbox/runtime.ts';

// sources/lxmusic/main/scripts.ts
// 洛雪自定义源脚本的静态处理和脚本库：读头注释、基本校验、把 { script } 这类 JSON 包装剥掉，校验脚本在
// inited 里声明的平台，以及把脚本存进模组自己的 api.storage。这里不运行脚本（运行在 sandboxHost.ts）。
// 头注释的解析、校验规则和 JSON 包装的处理取自 PR #1177（作者 baixiao0919）的 lxSourceParser.ts。

/** 洛雪脚本用的平台键里这个模组有曲库的四家。 */
export const LX_PLATFORMS = ['kw', 'kg', 'tx', 'wy'] as const;
export type LxPlatform = typeof LX_PLATFORMS[number];
/** 洛雪的音质档，从低到高。 */
export const LX_QUALITIES = ['128k', '320k', 'flac', 'flac24bit'] as const;
export type LxQuality = typeof LX_QUALITIES[number];
// `search` 也在其中：脚本在 inited 里自己声明它，管理页据此列出「可搜索」，探测时实调它。
const LX_ACTIONS = ['musicUrl', 'lyric', 'pic', 'search'] as const;
export type LxAction = typeof LX_ACTIONS[number];

/** 单个脚本的大小上限（UTF-8 字节）。 */
export const MAX_SCRIPT_BYTES = 2 * 1024 * 1024;
/** 脚本库里最多存几个。 */
export const MAX_SCRIPTS = 32;

export const isLxPlatform = (value: unknown): value is LxPlatform => (LX_PLATFORMS as readonly unknown[]).includes(value);

/** 脚本对一家平台声明的能力。 */
export interface LxPlatformSupport {
    actions: LxAction[];
    qualities: LxQuality[];
}
export type LxDeclaredSources = Partial<Record<LxPlatform, LxPlatformSupport>>;

/**
 * 一个脚本怎么用。与宿主的音源三态同名同义：
 * - enabled：搜索、按 id 取对应歌曲、出地址、歌词都参与；
 * - matching：只参与「按 id 取对应歌曲」（给换源当 id 级载体），不出地址、不搜索、不取歌词；
 * - disabled：完全不参与。
 */
export type LxScriptState = 'enabled' | 'matching' | 'disabled';
export const LX_SCRIPT_STATES: readonly LxScriptState[] = ['enabled', 'matching', 'disabled'];
export const isLxScriptState = (value: unknown): value is LxScriptState => (LX_SCRIPT_STATES as readonly unknown[]).includes(value);

/** 脚本库里的一条（不含脚本原文）。 */
export interface LxScriptRecord {
    id: string;
    info: LxScriptInfo;
    sources: LxDeclaredSources;
    importedAt: number;
    /** 导入时的文件名，只是给人看的。 */
    fileName: string;
    /** 怎么用这个脚本；旧记录没有这个字段，读的时候当 enabled。 */
    state: LxScriptState;
}

/** 导入失败的原因，client 按它给出本地化的提示。 */
export type LxImportFailure = 'too-large' | 'not-a-script' | 'no-platform' | 'too-many' | 'load-failed' | 'unreadable' | 'invalid-url' | 'download-failed';

export class LxImportError extends Error {
    readonly code: LxImportFailure;
    constructor(code: LxImportFailure, detail = '') {
        super(detail ? `${code}: ${detail}` : code);
        this.name = 'LxImportError';
        this.code = code;
    }
}

const clip = (value: string, max: number) => value.trim().slice(0, max);

/** 从脚本开头的块注释里读 @name 等信息。 */
export const parseLxHeader = (code: string, fallbackName: string): LxScriptInfo => {
    const info: LxScriptInfo = { name: clip(fallbackName, 48) || 'script' };
    const header = code.slice(0, 4000);
    // 只扫开头的块注释，免得命中正文里的 @xxx。
    const block = /\/\*\*?([\s\S]*?)\*\//.exec(header);
    const pattern = /@(\w+)[ \t]+(.+)/g;
    for (let match = pattern.exec(block ? block[1] : ''); match; match = pattern.exec(block ? block[1] : '')) {
        const value = match[2];
        if (match[1] === 'name' && value.trim()) info.name = clip(value, 48);
        else if (match[1] === 'description') info.description = clip(value, 120);
        else if (match[1] === 'version') info.version = clip(value, 32);
        else if (match[1] === 'author') info.author = clip(value, 48);
        else if (match[1] === 'homepage') info.homepage = clip(value, 256);
    }
    return info;
};

/** 把文件内容规整成脚本文本：有的「音源」以 JSON 分发（{ name, script }）。 */
export const normalizeLxScript = (raw: string): string => {
    const text = raw.replace(/^\uFEFF/, '').trim();
    if (text.startsWith('{') && text.endsWith('}')) {
        try {
            const wrapped = JSON.parse(text) as Record<string, unknown>;
            for (const key of ['script', 'source', 'code', 'js', 'rawScript']) {
                const value = wrapped[key];
                if (typeof value === 'string' && value.length > 0) return value.trim();
            }
        } catch {
            // 不是 JSON，当脚本看。
        }
    }
    return text;
};

/**
 * 不运行脚本的基本检查。不要求字面的 `globalThis.lx`：混淆过的脚本写的是 `globalThis['\x6c\x78']`，
 * 真正的判定是运行时它有没有 send('inited')。
 */
export const validateLxScript = (code: string): void => {
    if (Buffer.byteLength(code, 'utf8') > MAX_SCRIPT_BYTES) throw new LxImportError('too-large');
    if (code.length < 40 || /^\s*<(!doctype|html)/i.test(code)) throw new LxImportError('not-a-script');
    if (!/globalThis|EVENT_NAMES|\brequest\b|\bsend\b|\blx\b/.test(code)) throw new LxImportError('not-a-script');
};

/** 脚本在 inited 里声明的 `sources`：只留认得的平台、动作、音质，别的都丢掉（它是第三方代码给的数据）。 */
export const sanitizeDeclaredSources = (raw: unknown): LxDeclaredSources => {
    const out: LxDeclaredSources = {};
    if (!raw || typeof raw !== 'object') return out;
    for (const platform of LX_PLATFORMS) {
        const entry = (raw as Record<string, unknown>)[platform];
        if (!entry || typeof entry !== 'object') continue;
        const { actions, qualitys } = entry as { actions?: unknown; qualitys?: unknown };
        const kept: LxPlatformSupport = {
            actions: LX_ACTIONS.filter(action => Array.isArray(actions) && actions.includes(action)),
            qualities: LX_QUALITIES.filter(quality => Array.isArray(qualitys) && qualitys.includes(quality)),
        };
        if (!kept.actions.includes('musicUrl')) continue;
        // 没写音质的脚本按最低一档算。
        if (kept.qualities.length === 0) kept.qualities = ['128k'];
        out[platform] = kept;
    }
    return out;
};

/** 模组 storage 里这里用到的那几个方法。 */
export interface ScriptStorage {
    get<T = unknown>(key: string): Promise<T | undefined>;
    set(key: string, value: unknown): Promise<void>;
    delete(key: string): Promise<void>;
}

const INDEX_KEY = 'scripts';
const ACTIVE_KEY = 'activeScript';
const PLATFORM_KEY = 'platform';
/** 搜索是否四家一起（true，缺省）还是只搜 `platform` 那一家。 */
const SEARCH_ALL_KEY = 'searchAll';
const codeKey = (id: string) => `script:${id}`;

const isRecord = (value: unknown): value is LxScriptRecord => (
    !!value && typeof value === 'object'
    && typeof (value as LxScriptRecord).id === 'string'
    && typeof (value as LxScriptRecord).info?.name === 'string'
);

/** 读清单时把旧记录缺的 state 补成 enabled（发布过的数据不能改名，只能补默认值）。 */
const withState = (record: LxScriptRecord): LxScriptRecord => ({
    ...record,
    state: isLxScriptState(record.state) ? record.state : 'enabled',
});

/** 脚本库：清单、原文、当前用哪个、搜哪家平台。都在模组自己的 storage 里。 */
export const createScriptLibrary = (storage: ScriptStorage) => {
    let cache: { records: LxScriptRecord[]; activeId: string | null; platform: LxPlatform | null; searchAll: boolean } | null = null;

    const read = async () => {
        if (cache) return cache;
        const [index, activeId, platform, searchAll] = await Promise.all([
            storage.get(INDEX_KEY), storage.get(ACTIVE_KEY), storage.get(PLATFORM_KEY), storage.get(SEARCH_ALL_KEY),
        ]);
        const records = (Array.isArray(index) ? index.filter(isRecord) : [])
            .map(record => withState({ ...record, sources: sanitizeDeclaredSources(record.sources) }));
        cache = {
            records,
            activeId: records.some(record => record.id === activeId) ? activeId as string : records[0]?.id ?? null,
            platform: isLxPlatform(platform) ? platform : null,
            // 没存过就是四家一起搜：这是这个模组的默认。
            searchAll: searchAll !== false,
        };
        return cache;
    };

    return {
        /**
         * 清单与各家平台。多脚本并存后，能用的平台取所有「启用」脚本的并集：一家平台只要有一个启用的脚本
         * 声明了它就能搜能用；「只用于匹配」的脚本不出地址也不搜，但仍被列在 scripts 里给管理页显示。
         * `active`/`activeId` 保留给榜单和兼容：取第一个启用的脚本，没有就原来的选择。
         */
        async state() {
            const { records, activeId, platform, searchAll } = await read();
            const enabled = records.filter(record => record.state === 'enabled');
            const active = enabled[0] ?? records.find(record => record.id === activeId) ?? null;
            const supported = LX_PLATFORMS.filter(key => enabled.some(record => record.sources[key]));
            return {
                scripts: records,
                enabled,
                active,
                platform: platform && supported.includes(platform) ? platform : supported[0] ?? null,
                platforms: supported,
                searchAll: searchAll && supported.length > 1,
            };
        },
        async code(id: string): Promise<string | null> {
            const code = await storage.get(codeKey(id));
            return typeof code === 'string' ? code : null;
        },
        /** 存一个脚本并设为当前的。 */
        async add(record: LxScriptRecord, code: string) {
            const state = await read();
            if (state.records.length >= MAX_SCRIPTS) throw new LxImportError('too-many');
            await storage.set(codeKey(record.id), code);
            // 规范化后入库：调用方给的旧记录可能没 state / 声明没过滤，缓存和落盘都以规范后的为准。
            const normalized = withState({ ...record, sources: sanitizeDeclaredSources(record.sources) });
            state.records = [...state.records, normalized];
            state.activeId = record.id;
            await storage.set(INDEX_KEY, state.records);
            await storage.set(ACTIVE_KEY, record.id);
        },
        /** 按名称更新已有脚本：保留 id 与三态，换掉原文、头部信息和声明能力。 */
        async replace(record: LxScriptRecord, code: string): Promise<boolean> {
            const state = await read();
            const index = state.records.findIndex(item => item.id === record.id);
            if (index < 0) return false;
            await storage.set(codeKey(record.id), code);
            const normalized = withState({ ...record, state: state.records[index].state, sources: sanitizeDeclaredSources(record.sources) });
            const records = [...state.records];
            records[index] = normalized;
            state.records = records;
            await storage.set(INDEX_KEY, records);
            return true;
        },
        async select(id: string): Promise<boolean> {
            const state = await read();
            if (!state.records.some(record => record.id === id)) return false;
            state.activeId = id;
            await storage.set(ACTIVE_KEY, id);
            return true;
        },
        /** 改一个脚本的用法（启用 / 只用于匹配 / 停用）。状态就写在清单这一条上。 */
        async setState(id: string, next: LxScriptState): Promise<boolean> {
            const state = await read();
            const index = state.records.findIndex(record => record.id === id);
            if (index < 0) return false;
            const records = [...state.records];
            records[index] = { ...records[index], state: next };
            state.records = records;
            await storage.set(INDEX_KEY, records);
            return true;
        },
        async remove(id: string): Promise<boolean> {
            const state = await read();
            if (!state.records.some(record => record.id === id)) return false;
            state.records = state.records.filter(record => record.id !== id);
            if (state.activeId === id) state.activeId = state.records[0]?.id ?? null;
            await storage.set(INDEX_KEY, state.records);
            if (state.activeId) await storage.set(ACTIVE_KEY, state.activeId);
            else await storage.delete(ACTIVE_KEY);
            await storage.delete(codeKey(id));
            return true;
        },
        async setPlatform(platform: LxPlatform) {
            const state = await read();
            state.platform = platform;
            await storage.set(PLATFORM_KEY, platform);
        },
        /** 四家一起搜，或只搜当前那一家。 */
        async setSearchAll(all: boolean) {
            const state = await read();
            state.searchAll = all;
            await storage.set(SEARCH_ALL_KEY, all);
        },
    };
};

export type ScriptLibrary = ReturnType<typeof createScriptLibrary>;

// ---- 从链接导入（命令「洛雪音源：从链接导入自定义源脚本」） ----

/** GitHub 上的脚本可以改从这里下：镜像站在原地址前面加一段（地址去掉协议）。 */
export const GITHUB_MIRROR_PREFIX = 'https://gh-proxy.org/';
/** 走镜像的宿主：GitHub 的网页、raw、gist 和 github.io。 */
const GITHUB_HOST = /(^|\.)(github\.com|githubusercontent\.com|github\.io)$/i;
/** 真脚本的下载地址不会比这更长。 */
const MAX_ADDRESS_LENGTH = 4096;

/** 用户粘进来的脚本地址：只收 http(s)，空或不合法算 `invalid-url`。 */
export const parseScriptAddress = (value: unknown): URL => {
    const raw = typeof value === 'string' ? value.trim() : '';
    if (raw === '' || raw.length > MAX_ADDRESS_LENGTH) throw new LxImportError('invalid-url');
    let url: URL;
    try {
        url = new URL(raw);
    } catch {
        throw new LxImportError('invalid-url');
    }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new LxImportError('invalid-url');
    return url;
};

/**
 * 真正拿去下载的地址：用户开了镜像加速、且地址在 GitHub 上时走 `gh-proxy.org`（前缀 + 原地址去掉协议，
 * 与 `https://gh-proxy.org/raw.githubusercontent.com/...` 的惯例一致），其它地址原样。
 */
export const downloadAddressFor = (url: URL, mirror: boolean): string => (
    mirror && GITHUB_HOST.test(url.hostname)
        ? `${GITHUB_MIRROR_PREFIX}${url.href.replace(/^https?:\/\//, '')}`
        : url.href
);
