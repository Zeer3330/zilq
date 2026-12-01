import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import type { Readable } from 'node:stream';
import type { FoliumSourceAudioQuality, FoliumSourceMainApi, FoliumSourceSong } from '@folia/folium';
import { CatalogError, createCatalog, parseSongId } from './catalog.ts';
import type { CatalogFetch } from './catalog.ts';
import { createEgress, EgressBlockedError } from './egress.ts';
import { createConcurrencyGate, createRateGate, guardStream, LIMITS, RateLimitedError } from './rateLimit.ts';
import { buildMusicInfo, LX_TO_QUALITY, pickStrictLxQuality, QUALITY_TO_LX } from './musicInfo.ts';
import type { LxQuality } from './scripts.ts';
import { mapLimit, mapLimitResult } from './asyncUtils.ts';
import { isAudioMediaType } from './mediaType.ts';
import { hostnameBlockReason } from './egressGuard.ts';
import { createLxSandbox, PROBE_CALL_TIMEOUT_MS, PROBE_DIAGNOSTIC_TIMEOUT_MS, SANDBOX_PARTITION } from './sandboxHost.ts';
import type { LxSandboxScript } from './sandboxHost.ts';
import {
    createScriptLibrary, downloadAddressFor, isLxPlatform, isLxScriptState, LxImportError, LX_QUALITIES, MAX_SCRIPT_BYTES, normalizeLxScript,
    parseLxHeader, parseScriptAddress, sanitizeDeclaredSources, validateLxScript,
} from './scripts.ts';
import type { LxAction, LxPlatform, LxPlatformSupport, LxScriptRecord } from './scripts.ts';
import { CACHE_KEY, deserializeCache, emptyCaches, serializeCache } from './cacheStore.ts';
import {
    PROBE_CACHE_KEY, deserializeProbeCache, emptyProbeCache, serializeProbeCache,
    hashScriptCode, SLOW_STREAK_THRESHOLD,
} from './probeCache.ts';
import type { FlatDiagnostic, FlatSlowScript } from './probeCache.ts';
import type { ProbeCell } from './probeTypes.ts';
import {
    FAILURE_CACHE_KEY, FAILURE_TTL_MS, MAX_FAILURES, deserializeFailureCache, emptyFailureCache, failureKey,
    serializeFailureCache,
} from './failureCache.ts';
import type { FlatFailure } from './failureCache.ts';
import { LATENCY_CACHE_KEY, deserializeLatency, serializeLatency } from './latencyCache.ts';
import { computePools, fallbackCandidates, latencyKey, poolCandidates, pooledScriptIds } from './probeRanking.ts';
import type { LatencyEntry, LatencyPools } from './probeRanking.ts';
import { PROBE_KEYWORD, probeSampleFor } from './probeSamples.ts';
import { BUILTIN_SCRIPT_BUNDLES, bundleDownloadUrls, extractScriptUrls, isGenericScriptFileName, libraryReadUrl, scriptFallbackName } from './scriptBundle.ts';

// sources/lxmusic/main/index.ts
// 洛雪音源模组的 main 入口。三块互不相通的东西接在一起：
//   - 曲库（catalog.ts）：模组自己的代码请求四家平台的公开接口，地址写死在模组里，走 api.net.fetch（默认会话、
//     跟系统代理），一律不带凭据（credentials: 'omit'）；
//   - 脚本（scripts.ts、sandboxHost.ts）：用户导入的洛雪自定义源脚本存在模组自己的 api.storage，跑在隐藏沙箱窗口里，
//     只用来给一首歌出播放地址（声明了的话也出歌词）；
//   - 受控出口（egress.ts）：脚本的 lx.request 和它给的音频地址只从这里出去，拦本机与内网。音频不把脚本给的地址
//     交给主窗口，交的是 folia-mod://lxmusic/_media/stream/…（api.media.serve），由出口带 Range 转发。
// 没导入脚本时这里什么都不做：不开窗口、不联网（client 那边 getAvailability 答「没配好」，宿主不来问）。
// 窗口经 folium.rpc 调这里（宿主只放主窗口的调用进来）；每个调用回 { ok: true, data } 或 { ok: false, code, message }。

/** 签发出去的音频地址多久之内有效。 */
const STREAM_TTL_MS = 6 * 60 * 60 * 1000;
const MAX_STREAMS = 256;
/** 下载 token 的有效期：下载可能续传跨天，给得比播放流长；过期重新 resolve 即可。 */
const DOWNLOAD_TTL_MS = 24 * 60 * 60 * 1000;
const MAX_DOWNLOADS = 64;
const CATALOG_TIMEOUT_MS = 12_000;

/** 下载文件名：跨 OS 的非法字符去掉，够短；和渲染层的 sanitizeDownloadFileName 同规则。 */
const sanitizeFileName = (name: string): string => (
    name.replace(/[<>:"/\\|?*\u0000-\u001F]/g, '_').replace(/\s+/g, ' ').trim().replace(/[. ]+$/, '').slice(0, 120) || 'track'
);
/** 从脚本给的真实地址猜文件扩展名；只认常见音频格式，接口路径（.php/.aspx…）一律当 mp3。 */
const AUDIO_EXTENSIONS = new Set(['mp3', 'flac', 'm4a', 'aac', 'ogg', 'wav', 'opus', 'wma']);
const extensionOfUrl = (url: string): string => {
    try {
        const name = new URL(url).pathname.split('/').pop() ?? '';
        const ext = name.includes('.') ? name.slice(name.lastIndexOf('.') + 1).toLowerCase() : '';
        return AUDIO_EXTENSIONS.has(ext) ? ext : 'mp3';
    } catch { return 'mp3'; }
};
/**
 * 签发地址前探一下脚本给的地址能不能出声：带 Range 要一个字节，正常中转 1~2 秒足够。
 * 这是全失败歌的耗时大头——「call 拿到地址但探链失败」的脚本要在这里等满超时才认输。
 * 分级（probeTimeoutFor）：正常档 2s、慢脚本 1.5s，单 worker 最坏从 3+3=6s 压到 3+2=5s。
 */
const AUDIO_PROBE_TIMEOUT_MS = 2_000;
/** 曲库一个回答的上限（歌单详情一次给全，会有几 MB）。 */
const MAX_CATALOG_BYTES = 16 * 1024 * 1024;
const MAX_PAGE = 100;
/**
 * 探测/补档/取流的并发：出口闸已经放宽（total 16 / perHost 8 / 队列 32），这里的并发可以给足，
 * 22 个（脚本×平台）组合从 6 轮压到 3 轮。沙箱每个脚本一个窗口，并发开窗口也在这里受益。
 */
const SCRIPT_CONCURRENCY = 8;
const PLATFORM_CONCURRENCY = 4;
const AUDIO_CONCURRENCY = 6;
/** 补档从高到低：高档先记进能力表，择优时更有把握。 */
const LX_QUALITY_ORDER = [...LX_QUALITIES].reverse();
/** 音质能力表：探测过的歌记下「哪个脚本的哪一档真的能出声」，给后续取流择优用。 */
const CAPABILITY_TTL_MS = 30 * 60 * 1000;
const MAX_CAPABILITIES = 512;
/**
 * 多档载体缓存：一首歌几档能出声的地址一次取齐，切档时直接签发、不再问脚本也不再探链。
 * 比 stream 的 6h TTL 短得多：中转给的真实地址本身常常只活几分钟，缓存太久会签出死链。
 */
const CARRIER_TTL_MS = 10 * 60 * 1000;
const MAX_CARRIERS = 256;

type RpcResult<T> = { ok: true; data: T } | { ok: false; code: string; message: string };

const failure = (error: unknown): RpcResult<never> => {
    if (error instanceof LxImportError) return { ok: false, code: `import:${error.code}`, message: error.message };
    if (error instanceof CatalogError) return { ok: false, code: error.code, message: error.message };
    if (error instanceof EgressBlockedError) return { ok: false, code: 'blocked', message: error.message };
    return { ok: false, code: 'failed', message: error instanceof Error ? error.message : String(error) };
};

/** 开发时放行的本机假服务（`主机:端口`）：只在没打包的应用里读，正式版不认这个环境变量。 */
const devAllowance = (): ((hostname: string, port: number) => boolean) => {
    const raw = (process as { defaultApp?: boolean }).defaultApp ? process.env.FOLIA_LXMUSIC_DEV_ALLOW : undefined;
    const allowed = new Set((raw ?? '').split(',').map(entry => entry.trim().toLowerCase()).filter(Boolean));
    return (hostname, port) => allowed.has(`${hostname.toLowerCase()}:${port}`);
};

/** main 入口。 */
export default function activate(api: FoliumSourceMainApi): void {
    // 错误的文字有的来自脚本：只留一行、截短了再进日志。
    const log = (message: string, error?: unknown) => {
        const detail = error === undefined ? '' : (error instanceof Error ? error.message : typeof error === 'string' ? error : 'unknown error').replace(/\s+/g, ' ').slice(0, 300);
        api.log.warn(detail ? `[LxMusic] ${message}: ${detail}` : `[LxMusic] ${message}`);
    };
    const allow = devAllowance();
    const rate = createRateGate(LIMITS.rate);
    const egress = createEgress({ allow, gate: (hostname, signal) => rate.take(hostname, signal) });
    // 音频转发另用一套桶，也宽得多：那是播放器发起的请求（拖动时一连串带 Range 的），脚本催不动它；脚本把自己的额度
    // 用光了也不该让歌放不出来。
    const audioRate = createRateGate(LIMITS.audioRate);
    const audioEgress = createEgress({ allow, gate: (hostname, signal) => audioRate.take(hostname, signal) });
    const library = createScriptLibrary(api.storage);

    let runtimeCode: string | null = null;
    const sandbox = createLxSandbox({
        session: api.net.session(SANDBOX_PARTITION),
        hidden: options => api.windows.hidden(options),
        egress,
        concurrency: createConcurrencyGate(LIMITS.concurrency),
        // 沙箱页面里的运行环境，和这个入口一起构建出来放在模组文件夹里。
        runtimeCode: () => (runtimeCode ??= fs.readFileSync(path.join(__dirname, 'sandbox.cjs'), 'utf8')),
        isAllowed: () => api.windows.mainWindowPresent(),
        log,
    });
    // 隐藏窗口不能在主窗口走了之后让应用活着：跟着关，下次用到再开。
    api.windows.onMainWindowChanged((present) => { if (!present) sandbox.destroy(); });
    api.onBeforeUnload(() => sandbox.destroy());
    api.onBeforeUnload(() => { for (const stream of forwarding.keys()) stream.destroy(); });

    const fetchText: CatalogFetch = async (url, options = {}) => {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? CATALOG_TIMEOUT_MS);
        try {
            const response = await api.net.fetch(url, {
                credentials: 'omit',
                signal: controller.signal,
                headers: { accept: 'application/json, text/plain, */*', ...(options.referer ? { referer: options.referer } : {}) },
            });
            if (!response.ok) throw new CatalogError('unavailable', `the platform answered HTTP ${response.status}`);
            const length = Number(response.headers.get('content-length'));
            if (length > MAX_CATALOG_BYTES) throw new CatalogError('invalid-response', 'the answer is too large');
            const text = await response.text();
            if (text.length > MAX_CATALOG_BYTES) throw new CatalogError('invalid-response', 'the answer is too large');
            return text;
        } catch (error) {
            if (error instanceof CatalogError) throw error;
            throw new CatalogError('network', error instanceof Error ? error.message : String(error));
        } finally {
            clearTimeout(timer);
        }
    };
    const catalog = createCatalog(fetchText);

    const publicState = async () => {
        const state = await library.state();
        // 记录可能指向已被移除或停用的脚本，这里现查一次名字，查不到就只留 id，不拿一个旧名字冒充。
        const withName = (record: LastAudioRecord) => ({
            scriptId: record.scriptId,
            scriptName: state.scripts.find(entry => entry.id === record.scriptId)?.info.name ?? '',
            platform: record.platform,
            quality: record.quality,
            nativeId: record.nativeId,
            // 这首歌实测能出声的全部档（宿主口径）：给「切档前先知道这首歌有几档」的地方用。
            // 能力表记「实调验证过」，载体缓存记「已经缓冲的地址」，两条路径各自写入，
            // 命中预填载体时不再调 sandbox、能力表就不会补上那一档——所以这里取并集，至少含本次出声那档。
            availableQualities: hostQualitiesOf(record),
            // 这首歌的全档实测还在跑。
            measuring: measuring.has(songKey(record.platform, record.nativeId)),
        });
        return {
            // 最近一次出地址的脚本/档位（音质页显示「洛雪音源：脚本名」用）。
            lastAudio: lastAudio ? withName(lastAudio) : null,
            // 最近几首各自的情况：预取会把「最近一次」换成下一首，音质页不能拿别人的记录当自己的。
            // 它按当前载体的 id 在这里挑，挑不到就如实说不知道，而不是显示上一首的档位。
            recentAudio: [...recentAudio.values()].reverse().map(withName),
            // 管理页要的是「每一条脚本」：三态、声明的能力、导入时间都给全；查找用脚本自己的 id。
            scripts: state.scripts.map(record => ({
                id: record.id,
                name: record.info.name,
                version: record.info.version ?? '',
                author: record.info.author ?? '',
                fileName: record.fileName,
                importedAt: record.importedAt,
                state: record.state,
                platforms: Object.keys(record.sources),
                // 每家平台声明了哪些 action / 音质：管理页列出「可搜索 / 可出地址 / 歌词」用。
                sources: record.sources,
            })),
            activeId: state.active?.id ?? null,
            platform: state.platform,
            platforms: state.platforms,
            searchAll: state.searchAll,
        };
    };

    /**
     * 脚本原文 → 校验 → 沙箱里跑一遍 → 入库。选文件和从链接下载共用这一段，只是原文与文件名怎么来的不同。
     */
    const importScriptText = async (raw: string, fileName: string) => {
        const code = normalizeLxScript(raw);
        validateLxScript(code);
        const record: LxScriptRecord = {
            id: crypto.randomUUID(),
            info: parseLxHeader(code, fileName.replace(/\.[^.]+$/, '')),
            sources: {},
            importedAt: Date.now(),
            fileName,
            // 新导入的脚本默认启用：跟宿主音源的默认一致，管理页里可随时切到匹配 / 停用。
            state: 'enabled',
        };
        // 先在沙箱里跑一遍：它得声明自己支持哪几家，才算一个能用的脚本。
        let declared: unknown;
        try {
            declared = await sandbox.load({ id: record.id, code, info: record.info });
        } catch (error) {
            sandbox.destroy(record.id);
            throw new LxImportError('load-failed', error instanceof Error ? error.message : String(error));
        }
        record.sources = sanitizeDeclaredSources(declared);
        if (Object.keys(record.sources).length === 0) {
            sandbox.destroy(record.id);
            throw new LxImportError('no-platform');
        }
        try {
            await library.add(record, code);
        } catch (error) {
            sandbox.destroy(record.id);
            throw error;
        }
        // 成功：这个窗口留着（id 就是正式 id），后续取地址直接复用。
        return publicState();
    };

    /**
     * 一键导入库里的单条脚本：同名替换（保留三态与 id），不同名新增。
     * 脚本要在沙箱里跑一遍 inited 才算可用，和手动导入走同一道校验。
     */
    const importBundleScript = async (raw: string, fileName: string, fallbackName: string): Promise<{ id: string; updated: boolean; name: string }> => {
        const code = normalizeLxScript(raw);
        validateLxScript(code);
        const info = parseLxHeader(code, fallbackName);
        const existing = (await library.state()).scripts.find(record => (
            record.info.name === info.name
            || (!isGenericScriptFileName(fileName) && record.fileName === fileName)
        ));
        const record: LxScriptRecord = {
            id: existing?.id ?? crypto.randomUUID(),
            info,
            sources: {},
            importedAt: Date.now(),
            fileName: fileName.slice(0, 120),
            state: existing?.state ?? 'enabled',
        };
        let declared: unknown;
        try {
            // 同名替换会复用同一个 id：旧窗口已经发过 inited，再问也拿不到 sources，必须先关掉重开。
            sandbox.destroy(record.id);
            // 批量导入用短超时：库里有的脚本永远不发 inited，手动导入仍给足 15 秒。
            declared = await sandbox.load({ id: record.id, code, info }, 8_000);
        } catch (error) {
            sandbox.destroy(record.id);
            throw new LxImportError('load-failed', error instanceof Error ? error.message : String(error));
        }
        record.sources = sanitizeDeclaredSources(declared);
        if (Object.keys(record.sources).length === 0) {
            sandbox.destroy(record.id);
            throw new LxImportError('no-platform');
        }
        if (existing) {
            await library.replace(record, code);
        } else {
            await library.add(record, code);
        }
        return { id: record.id, updated: Boolean(existing), name: info.name };
    };

    /** 从地址下载脚本原文；非 2xx、超时、超过大小上限都换成导入失败的原因。 */
    const downloadScriptText = async (address: string, timeoutMs: number = CATALOG_TIMEOUT_MS): Promise<string> => {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), timeoutMs);
        try {
            const response = await api.net.fetch(address, {
                credentials: 'omit',
                signal: controller.signal,
                headers: { accept: 'text/plain, application/javascript, */*' },
            });
            if (!response.ok) throw new LxImportError('download-failed', `HTTP ${response.status}`);
            const length = Number(response.headers.get('content-length'));
            if (Number.isFinite(length) && length > MAX_SCRIPT_BYTES) throw new LxImportError('too-large');
            const text = await response.text();
            if (Buffer.byteLength(text, 'utf8') > MAX_SCRIPT_BYTES) throw new LxImportError('too-large');
            return text;
        } catch (error) {
            if (error instanceof LxImportError) throw error;
            throw new LxImportError('download-failed', error instanceof Error ? error.message : String(error));
        } finally {
            clearTimeout(timer);
        }
    };

    /** 把一条清单记录变成可喂给沙箱的脚本（取原文）。 */
    const sandboxScript = async (record: LxScriptRecord): Promise<LxSandboxScript> => {
        const code = await library.code(record.id);
        if (code === null) throw new CatalogError('unavailable', 'the script text is missing');
        return { id: record.id, code, info: record.info };
    };

    // 按平台实测的取链延迟与优选池；启动时后台探测一次，取流只并发问最快的几个脚本。
    let latencies = new Map<string, LatencyEntry>();
    let pools: LatencyPools = {};

    /**
     * 找所有「启用」且声明了 `platform` 某能力的脚本，按加入顺序排。取地址时依次试，第一家取不到就换下一家——
     * 这正是多脚本并存的意义：单个脚本不保证对每家平台、每首歌都能出地址。
     * 「只用于匹配」和「停用」的脚本不参与这里（matching 只留给出 id 载体，不出地址不搜索）。
     */
    const enabledScriptsFor = async (
        platform: LxPlatform,
        action: LxAction,
        round: 'pool' | 'fallback' | 'all' = 'all',
    ): Promise<{ script: LxSandboxScript; record: LxScriptRecord; support: LxPlatformSupport }[]> => {
        const state = await library.state();
        const supportOf = new Map(state.enabled
            .map(record => [record.id, record.sources[platform]] as const)
            .filter((pair): pair is readonly [string, LxPlatformSupport] => Boolean(pair[1] && pair[1]!.actions.includes(action))));
        // 取链分两轮：第一轮只问优选池，第二轮只问池外但探测确认可用的脚本。其他 action 不受影响。
        let order = [...supportOf.keys()];
        if (action === 'musicUrl' && round === 'pool') order = poolCandidates(order, platform, pools);
        if (action === 'musicUrl' && round === 'fallback') order = fallbackCandidates(order, platform, pools, latencies);
        const out: { script: LxSandboxScript; record: LxScriptRecord; support: LxPlatformSupport }[] = [];
        for (const id of order) {
            const record = state.enabled.find(item => item.id === id);
            const support = supportOf.get(id);
            if (!record || !support) continue;
            out.push({ script: await sandboxScript(record), record, support });
        }
        return out;
    };

    // 签发出去的音频地址：`once` 参数 → 脚本给的真实地址；下载另用一套 token，互不挤占过期淘汰。
    const streams = new Map<string, { url: string; expiresAt: number }>();
    const downloads = new Map<string, { url: string; expiresAt: number; fileName: string; platform: string; quality: string }>();

    /** 脚本给的地址：只收 http(s)，本机或内网当场拒掉。 */
    const checkedMediaUrl = (value: unknown): string => {
        const raw = typeof value === 'string' ? value : (value as { url?: unknown } | null)?.url;
        if (typeof raw !== 'string' || raw.length > 4096) throw new CatalogError('invalid-response', 'the script returned no address');
        let url: URL;
        try { url = new URL(raw.trim()); }
        catch { throw new CatalogError('invalid-response', 'the script returned something that is not an address'); }
        if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new EgressBlockedError('protocol', url.protocol);
        return url.href;
    };

    // rpc 的参数来自另一个进程，类型上写的不作数：id 要自己读。
    const idOf = (song: unknown): string => {
        const id = song && typeof song === 'object' ? (song as { id?: unknown }).id : undefined;
        return typeof id === 'string' ? id : '';
    };

    // 最近一次出过地址的歌。song 一起留着：音质页要「按当前这首歌再实测一遍全部档位」时，
    // main 不必再让渲染层把歌传回来。
    type LastAudioRecord = {
        scriptId: string; scriptName: string; platform: LxPlatform; nativeId: string; quality: string; song: FoliumSourceSong;
    };
    let lastAudio: LastAudioRecord | null = null;
    /**
     * 最近几首各自最后一次出地址的结果（按歌键，最近用的排最后）。
     * 预取会替下一首提前取址，那也会写「最近一次」——只留一条的话，音质页就会拿下一首的档位
     * 冒充当前这首。按歌记着，音质页按当前载体挑，挑不到就说不知道。
     */
    const recentAudio = new Map<string, LastAudioRecord>();
    const RECENT_AUDIO_LIMIT = 8;

    type Capabilities = Map<string, Map<string, { qualities: Set<LxQuality>; at: number }>>;
    type Carriers = Map<string, Map<LxQuality, { url: string; scriptId: string; scriptName: string; at: number; verified: boolean }>>;
    let capabilities: Capabilities = new Map();
    let carriers: Carriers = new Map();
    let diagnostics = new Map<string, FlatDiagnostic>();
    let slowScripts = new Map<string, FlatSlowScript>();
    let failures = new Map<string, FlatFailure>();
    const filling = new Set<string>();
    /** 正在按「整首全部档位」实测的歌（音质页/下载共用同一个 id，避免并发重测）。 */
    const measuring = new Set<string>();
    const songKey = (platform: LxPlatform, nativeId: string) => `${platform}:${nativeId}`;

    const isSlowScript = (scriptId: string): boolean => (slowScripts.get(scriptId)?.streak ?? 0) >= SLOW_STREAK_THRESHOLD;
    const noteScriptTimeout = (scriptId: string): void => {
        const prev = slowScripts.get(scriptId);
        slowScripts.set(scriptId, { scriptId, streak: (prev?.streak ?? 0) + 1, at: Date.now() });
        scheduleSave();
    };
    const clearScriptFailures = (scriptId: string, key?: string): void => {
        if (slowScripts.has(scriptId)) { slowScripts.delete(scriptId); scheduleSave(); }
        if (key && failures.delete(failureKey(key, scriptId))) scheduleSave();
    };
    const isFailureLive = (key: string, scriptId: string): boolean => {
        const entry = failures.get(failureKey(key, scriptId));
        return Boolean(entry && Date.now() - entry.at < FAILURE_TTL_MS);
    };
    const rememberFailure = (scriptId: string, key: string, hash: string, note: string): void => {
        failures.set(failureKey(key, scriptId), { songKey: key, scriptId, hash, note: note.slice(0, 120), at: Date.now() });
        while (failures.size > MAX_FAILURES) failures.delete(failures.keys().next().value as string);
        scheduleSave();
    };
    const callTimeoutFor = (scriptId: string): number => isSlowScript(scriptId) ? PROBE_DIAGNOSTIC_TIMEOUT_MS : PROBE_CALL_TIMEOUT_MS;
    const probeTimeoutFor = (scriptId: string): number => isSlowScript(scriptId) ? PROBE_DIAGNOSTIC_TIMEOUT_MS : AUDIO_PROBE_TIMEOUT_MS;

    // 落盘尽力而为：防抖合并写入，退出前再 flush 一次。
    let saveTimer: ReturnType<typeof setTimeout> | undefined;
    const persistCaches = async () => {
        const state = await library.state();
        const enabled = new Set(state.enabled.map(record => record.id));
        await api.storage.set(CACHE_KEY, serializeCache(
            capabilities, carriers, Date.now(), CAPABILITY_TTL_MS, CARRIER_TTL_MS, enabled,
            Math.max(MAX_CAPABILITIES, MAX_CARRIERS),
        ));
        await api.storage.set(PROBE_CACHE_KEY, serializeProbeCache(diagnostics, slowScripts, Date.now()));
        await api.storage.set(FAILURE_CACHE_KEY, serializeFailureCache(failures, Date.now()));
        await api.storage.set(LATENCY_CACHE_KEY, serializeLatency(latencies, Date.now()));
    };
    const flushCaches = () => {
        if (saveTimer) { clearTimeout(saveTimer); saveTimer = undefined; }
        void persistCaches().catch(() => undefined);
    };
    const scheduleSave = () => {
        if (saveTimer) clearTimeout(saveTimer);
        saveTimer = setTimeout(() => { saveTimer = undefined; void persistCaches().catch(() => undefined); }, 1_000);
    };

    const restoreCaches = async () => {
        try {
            const raw = await api.storage.get(CACHE_KEY);
            if (!raw) return;
            const state = await library.state();
            const enabled = new Set(state.enabled.map(record => record.id));
            const restored = deserializeCache(raw, {
                now: Date.now(), capabilityTtlMs: CAPABILITY_TTL_MS, carrierTtlMs: CARRIER_TTL_MS,
                isScriptEnabled: id => enabled.has(id),
                isCarrierUrlAllowed: (url) => {
                    try {
                        const target = new URL(url);
                        if (url.length > 4096 || (target.protocol !== 'http:' && target.protocol !== 'https:')) return false;
                        const host = target.hostname.replace(/^\[|\]$/g, '');
                        const reason = hostnameBlockReason(host);
                        return !reason || allow(host, Number(target.port || (target.protocol === 'https:' ? 443 : 80)));
                    } catch { return false; }
                },
                maxSongs: Math.max(MAX_CAPABILITIES, MAX_CARRIERS),
            }) as { capabilities: Capabilities; carriers: Carriers };
            capabilities = restored.capabilities;
            carriers = restored.carriers;

            const known = new Set(state.scripts.map(record => record.id));
            const codePairs = await Promise.all(state.scripts.map(async record => [record.id, await library.code(record.id)] as const));
            const codes = new Map<string, string | null>(codePairs);
            const hashes = new Map<string, string>(codePairs
                .filter((pair): pair is readonly [string, string] => typeof pair[1] === 'string')
                .map(([id, code]) => [id, hashScriptCode(code)]));

            const latencyRaw = await api.storage.get(LATENCY_CACHE_KEY);
            if (latencyRaw) {
                latencies = deserializeLatency(latencyRaw, {
                    now: Date.now(), isScriptKnown: id => known.has(id), hashOf: id => hashes.get(id) ?? '',
                });
                pools = computePools(latencies.values(), AUDIO_CONCURRENCY, hashes);
            }

            const probeRaw = await api.storage.get(PROBE_CACHE_KEY);
            if (probeRaw) {
                const probeRestored = deserializeProbeCache(probeRaw, { now: Date.now(), isScriptKnown: id => known.has(id) });
                diagnostics = probeRestored.diagnostics;
                slowScripts = probeRestored.slowScripts;
            }
            const failureRaw = await api.storage.get(FAILURE_CACHE_KEY);
            if (failureRaw) {
                failures = deserializeFailureCache(failureRaw, {
                    now: Date.now(), isScriptKnown: id => known.has(id), codeOf: id => codes.get(id) ?? null,
                }).failures;
            }
        } catch {
            capabilities = emptyCaches().capabilities;
            carriers = emptyCaches().carriers;
            diagnostics = emptyProbeCache().diagnostics;
            slowScripts = emptyProbeCache().slowScripts;
            failures = emptyFailureCache().failures;
            latencies = new Map();
            pools = {};
        }
    };
    const restored: Promise<void> = restoreCaches();
    api.onBeforeUnload(() => { flushCaches(); });

    const clearSongCaches = () => {
        capabilities = new Map();
        carriers = new Map();
        failures = new Map();
        filling.clear();
        scheduleSave();
    };

    /** 签发前探一下脚本给的地址真能出声：带 Range 要一个字节，只看响应头。 */
    const probeAudioUrl = async (url: string, timeoutMs: number = 2_000): Promise<boolean> => {
        const target = new URL(url);
        const reason = hostnameBlockReason(target.hostname.replace(/^\[|\]$/g, ''));
        if (reason && !allow(target.hostname, Number(target.port || (target.protocol === 'https:' ? 443 : 80)))) return false;
        let answer: (Awaited<ReturnType<typeof audioEgress.open>>) | null = null;
        try {
            answer = await audioEgress.open({ url, headers: { 'accept-encoding': 'identity', range: 'bytes=0-0' }, timeoutMs });
            return (answer.statusCode === 200 || answer.statusCode === 206) && isAudioMediaType(answer.headers['content-type'] ?? '');
        } catch { return false; }
        finally { answer?.stream.destroy(); }
    };

    const knownQualities = (platform: LxPlatform, nativeId: string): LxQuality[] => (
        [...(capabilities.get(songKey(platform, nativeId))?.values() ?? [])]
            .flatMap(entry => [...entry.qualities])
            .filter((quality, index, all) => all.indexOf(quality) === index)
    );
    const getCarrier = (platform: LxPlatform, nativeId: string, quality: LxQuality) => carriers.get(songKey(platform, nativeId))?.get(quality) ?? null;
    /** 宿主档位由低到高的固定顺序：给音质页的列表排序，界面不必再排一次。 */
    const HOST_QUALITY_ORDER: FoliumSourceAudioQuality[] = ['standard', 'high', 'ultra', 'lossless', 'hires'];
    /**
     * 这首歌已知能出声的全部宿主档：能力表（实调验证过）∪ 载体缓存（地址已经缓冲好）∪ 本次实际出声那档。
     *
     * 只增不减：一次取址命中预填载体时不会写能力表，但那一档确实能出声，不能因此从列表里消失。
     * 顺序固定，音质页拿到的列表在切档前后完全一致——「切完档只剩当前档」不会再出现。
     */
    const hostQualitiesOf = (current: { platform: LxPlatform; nativeId: string; quality: string }): FoliumSourceAudioQuality[] => {
        const found = new Set<FoliumSourceAudioQuality>();
        for (const quality of knownQualities(current.platform, current.nativeId)) found.add(LX_TO_QUALITY[quality]);
        for (const quality of carriers.get(songKey(current.platform, current.nativeId))?.keys() ?? []) found.add(LX_TO_QUALITY[quality]);
        // 本次实际出声那档一定是真实存在的。main 侧已经换算成宿主档，老数据兜底也认洛雪档。
        const actual = HOST_QUALITY_ORDER.includes(current.quality as FoliumSourceAudioQuality)
            ? current.quality as FoliumSourceAudioQuality
            : null;
        if (actual) found.add(actual);
        return HOST_QUALITY_ORDER.filter(quality => found.has(quality));
    };
    // 在数据上「刚用过」的歌排到队尾：Map 的 set 不会移动已有键，不显式挪一下，
    // 一首放很久的歌会一直待在队首，缓存满时第一个被淘汰——档位信息就是这么丢的。
    const touch = <T>(map: Map<string, T>, key: string) => {
        const value = map.get(key);
        if (value === undefined) return;
        map.delete(key);
        map.set(key, value);
    };
    /**
     * 按宿主给的载体 id 在最近几首里找记录。宿主给的形如 `kg:xxxx`（平台 + 原生 id），
     * 也可能只有原生 id，两种都认；找不到就 null，让调用方自己决定退回什么。
     */
    const recentForId = (id: string): LastAudioRecord | null => {
        if (!id) return null;
        const direct = recentAudio.get(id);
        if (direct) return direct;
        for (const record of recentAudio.values()) {
            if (id === record.nativeId || id.endsWith(`:${record.nativeId}`)) return record;
        }
        return null;
    };
    const rememberCapability = (platform: LxPlatform, nativeId: string, scriptId: string, quality: LxQuality) => {
        const key = songKey(platform, nativeId);
        const byScript: Map<string, { qualities: Set<LxQuality>; at: number }> = capabilities.get(key) ?? new Map();
        const entry: { qualities: Set<LxQuality>; at: number } = byScript.get(scriptId) ?? { qualities: new Set<LxQuality>(), at: Date.now() };
        entry.qualities.add(quality);
        entry.at = Date.now();
        byScript.set(scriptId, entry);
        capabilities.set(key, byScript);
        touch(capabilities, key);
        while (capabilities.size > MAX_CAPABILITIES) capabilities.delete(capabilities.keys().next().value as string);
        scheduleSave();
    };
    const rememberCarrier = (platform: LxPlatform, nativeId: string, quality: LxQuality, url: string, scriptId: string, scriptName: string) => {
        const key = songKey(platform, nativeId);
        const byQuality: Map<LxQuality, { url: string; scriptId: string; scriptName: string; at: number; verified: boolean }> = carriers.get(key) ?? new Map();
        byQuality.set(quality, { url, scriptId, scriptName, at: Date.now(), verified: true });
        carriers.set(key, byQuality);
        touch(carriers, key);
        while (carriers.size > MAX_CARRIERS) carriers.delete(carriers.keys().next().value as string);
        scheduleSave();
    };

    const probeSample = async (platform: LxPlatform, keyword: string): Promise<FoliumSourceSong | null> => {
        try { return (await catalog.searchSongs(platform, keyword, 1, 0)).items[0] ?? null; }
        catch { return null; }
    };

    /** 异步补齐一首歌的全部音质载体，不挡首播。 */
    const fillCarriers = async (platform: LxPlatform, nativeId: string, song: FoliumSourceSong, record: LxScriptRecord): Promise<void> => {
        const key = `${songKey(platform, nativeId)}|${record.id}`;
        if (filling.has(key)) return;
        filling.add(key);
        const filledQualities: LxQuality[] = [];
        try {
            const script = await sandboxScript(record);
            const info = buildMusicInfo(platform, nativeId, song);
            const pending = LX_QUALITY_ORDER.filter(quality => !getCarrier(platform, nativeId, quality));
            if (pending.length === 0) return;
            await mapLimit(pending, AUDIO_CONCURRENCY, async quality => {
                try {
                    const answer = await sandbox.call(script, {
                        source: platform, action: 'musicUrl', info: { type: quality, musicInfo: info },
                    }, callTimeoutFor(script.id));
                    const url = checkedMediaUrl(answer);
                    if (await probeAudioUrl(url, probeTimeoutFor(script.id))) {
                        rememberCapability(platform, nativeId, record.id, quality);
                        rememberCarrier(platform, nativeId, quality, url, script.id, script.info.name);
                        filledQualities.push(quality);
                    }
                } catch { /* 一档不行不影响别的档 */ }
            });
        } catch { /* 补档是尽力而为 */ }
        finally {
            filling.delete(key);
            // 补档只影响正在出声的那首：告诉它的 client 去让音质页重读档位。
            // rpc.send 是 fire-and-forget，client 没在跑或没有主窗口时自然丢弃，音质页还有 3 秒补读兜底。
            if (filledQualities.length > 0 && lastAudio?.platform === platform && lastAudio.nativeId === nativeId && api.host.folium.minor >= 7) {
                api.rpc.send('qualitiesFilled', { platform, nativeId });
            }
        }
    };

    /**
     * 实调一首歌的全部档位：并发问所有脚本、逐档探链，命中就写进能力表与载体缓存，返回实测能出声的档。
     * 下载选档与音质页共用——两边要的是同一件事「这首歌到底有几档」，而不是脚本头部声明的那一份。
     * 音质页的用途：切档前把表补齐，切完档读到的仍然是一张完整的表，不会缩成一档再慢慢长回来。
     */
    const probeAllQualities = async (
        platform: LxPlatform, nativeId: string, song: FoliumSourceSong,
    ): Promise<FoliumSourceAudioQuality[]> => {
        const key = songKey(platform, nativeId);
        const info = buildMusicInfo(platform, nativeId, song);
        const found = new Set<FoliumSourceAudioQuality>();
        const probeRound = async (round: 'pool' | 'fallback') => {
            let candidates = await enabledScriptsFor(platform, 'musicUrl', round);
            if (candidates.length === 0) return;
            candidates = candidates.filter(candidate => !isFailureLive(key, candidate.script.id));
            const scripts = candidates.map(({ script }) => script);
            // 探测要问「全部四档」，不能用脚本头部声明的 support.qualities：
            // 很多脚本声明只写 128k，实际调用 flac/flac24bit 却能出声。播放侧的 fillCarriers
            // 正是靠 LX_QUALITY_ORDER 全档实调才发现这些高档的；下载探测必须同一口径。
            await mapLimit(scripts, AUDIO_CONCURRENCY, async script => {
                await mapLimit(LX_QUALITY_ORDER, AUDIO_CONCURRENCY, async lxQuality => {
                    try {
                        const url = checkedMediaUrl(await sandbox.call(script, {
                            source: platform, action: 'musicUrl', info: { type: lxQuality, musicInfo: info },
                        }, callTimeoutFor(script.id)));
                        if (!await probeAudioUrl(url, probeTimeoutFor(script.id))) return;
                        rememberCapability(platform, nativeId, script.id, lxQuality);
                        rememberCarrier(platform, nativeId, lxQuality, url, script.id, script.info.name);
                        found.add(LX_TO_QUALITY[lxQuality]);
                    } catch {
                        // 一档不行不影响别的档，也不影响别的脚本。
                    }
                });
            });
        };
        // 第一轮只问优选池；池里一档都没探到，才问池外但探测确认可用的脚本。
        await probeRound('pool');
        if (found.size === 0) await probeRound('fallback');
        // 高到低返回，宿主按这个顺序给档位按钮。
        const order: FoliumSourceAudioQuality[] = ['hires', 'lossless', 'high', 'standard'];
        return order.filter(quality => found.has(quality));
    };

    // ── 渐进式探测会话 ─────────────────────────────────────────────────────────────────────────
    // 只探一件事：每个脚本对每家平台能不能按 id 给出可出声的地址，以及一共花了多少毫秒。
    // 搜索和歌词都走宿主官方音源，这里不再探；报告里每格只有延迟（超时记 null）和是否进入优选池。
    type ProbeSlot = { byId: ProbeCell; ms: number | null; timeout: boolean; pool: boolean; qualities: string[] };
    type ProbeReport = {
        keyword: string;
        probedAt: number;
        done: boolean;
        scripts: Array<{ id: string; name: string; state: string; platforms: Record<string, ProbeSlot> }>;
    };
    type ProbeSession = { report: ProbeReport; slots: Map<string, ProbeSlot>; remaining: number };
    const probeSessions = new Map<string, ProbeSession>();
    let probeSeq = 0;
    const snapshotProbe = (report: ProbeReport): ProbeReport => JSON.parse(JSON.stringify(report)) as ProbeReport;
    const pendingCell = (): ProbeCell => ({ ok: false, note: 'pending', pending: true });

    /** 启动一次探测：先给骨架，脚本×平台逐格回填延迟，结束前算出各平台优选池。 */
    const startProbe = async () => {
        await restored;
        const state = await library.state();
        const session: ProbeSession = {
            report: {
                keyword: PROBE_KEYWORD,
                probedAt: Date.now(),
                done: false,
                scripts: state.scripts.map(record => ({
                    id: record.id,
                    name: record.info.name,
                    state: record.state,
                    platforms: Object.fromEntries((Object.keys(record.sources) as LxPlatform[]).map(platform => [platform, {
                        byId: pendingCell(), ms: null, timeout: false, pool: false,
                        qualities: record.sources[platform]?.qualities ?? [],
                    }])),
                })),
            },
            slots: new Map(),
            remaining: 0,
        };
        for (const record of state.scripts) {
            const scriptRow = session.report.scripts.find(row => row.id === record.id);
            if (!scriptRow) continue;
            for (const platform of Object.keys(record.sources)) session.slots.set(`${record.id}|${platform}`, scriptRow.platforms[platform]);
        }
        const id = `probe-${++probeSeq}`;
        probeSessions.set(id, session);
        if (probeSessions.size > 4) probeSessions.delete(probeSessions.keys().next().value as string);

        const finished = (async () => {
            const needed = [...new Set(state.scripts.flatMap(record => Object.keys(record.sources) as LxPlatform[]))];
            const pairResults = await mapLimit(needed, PLATFORM_CONCURRENCY, async platform => (
                [platform, await probeSampleFor(platform, () => probeSample(platform, PROBE_KEYWORD))] as const
            ));
            const samples = new Map<LxPlatform, FoliumSourceSong | null>(pairResults.filter((pair): pair is readonly [LxPlatform, FoliumSourceSong | null] => pair !== null));

            const loaded = await mapLimit(state.scripts, SCRIPT_CONCURRENCY, async record => {
                const script = await sandboxScript(record);
                return { record, script, hash: hashScriptCode(script.code) };
            });
            const usable = loaded.filter((entry): entry is { record: LxScriptRecord; script: LxSandboxScript; hash: string } => entry !== null);
            const hashes = new Map(usable.map(entry => [entry.record.id, entry.hash]));

            type Pair = { record: LxScriptRecord; script: LxSandboxScript; hash: string; platform: LxPlatform };
            const allPairs: Pair[] = usable.flatMap(({ record, script, hash }) =>
                (Object.keys(record.sources) as LxPlatform[]).map(platform => ({ record, script, hash, platform })));
            const pairs = [...allPairs.filter(pair => !isSlowScript(pair.record.id)), ...allPairs.filter(pair => isSlowScript(pair.record.id))];
            session.remaining = pairs.length;
            if (pairs.length === 0) session.report.done = true;

            const pendingFills = new Map<string, { platform: LxPlatform; nativeId: string; song: FoliumSourceSong; record: LxScriptRecord }>();
            const settle = (slot: ProbeSlot | undefined, cell: ProbeCell, ms: number | null, timeout: boolean) => {
                if (slot) { slot.byId = cell; slot.ms = ms; slot.timeout = timeout; }
                if (--session.remaining <= 0) session.report.done = true;
            };

            await mapLimit(pairs, SCRIPT_CONCURRENCY, async ({ record, script, hash, platform }) => {
                const slot = session.slots.get(`${record.id}|${platform}`);
                const support = record.sources[platform];
                const sample = samples.get(platform) ?? null;
                if (!support) {
                    settle(slot, { ok: false, note: 'not declared' }, null, false);
                    return;
                }
                const parsed = sample ? parseSongId(sample.id) : null;
                const musicInfo = parsed && sample ? buildMusicInfo(platform, parsed.nativeId, sample) : null;
                if (!support.actions.includes('musicUrl') || !musicInfo) {
                    settle(slot, { ok: false, note: musicInfo ? 'not declared' : 'no sample song' }, null, false);
                    return;
                }
                const timeoutMs = callTimeoutFor(record.id);
                const began = Date.now();
                let timedOut = false;
                let cell: ProbeCell;
                try {
                    const answer = await sandbox.call(script, {
                        source: platform, action: 'musicUrl',
                        info: { type: support.qualities[0] ?? '128k', musicInfo },
                    }, timeoutMs);
                    const url = checkedMediaUrl(answer);
                    const reachable = await probeAudioUrl(url, probeTimeoutFor(record.id));
                    cell = { ok: reachable, note: reachable ? '' : 'the address could not be probed' };
                } catch (error) {
                    const note = error instanceof Error ? error.message : String(error);
                    timedOut = /timed? ?out|did not answer/i.test(note);
                    cell = { ok: false, note: note.slice(0, 120) };
                }
                const ms = Date.now() - began;
                settle(slot, cell, cell.ok ? ms : null, timedOut);
                latencies.set(latencyKey(platform, record.id), {
                    platform, scriptId: record.id, hash, ms: cell.ok ? ms : null,
                    at: Date.now(), ok: cell.ok,
                });
                if (timedOut) noteScriptTimeout(record.id);
                else if (cell.ok) clearScriptFailures(record.id);
                if (cell.ok && parsed && sample) {
                    const key = songKey(platform, parsed.nativeId);
                    if (!pendingFills.has(key)) pendingFills.set(key, { platform, nativeId: parsed.nativeId, song: sample, record });
                }
            });

            pools = computePools(latencies.values(), AUDIO_CONCURRENCY, hashes);
            for (const row of session.report.scripts) {
                for (const [platform, slot] of Object.entries(row.platforms)) {
                    slot.pool = (pools[platform] ?? []).includes(row.id);
                }
            }
            // 探测为了取链给每个脚本都开过隐藏窗口；只留进池的那几个，其余立刻关掉，
            // 不然 18 个脚本会常驻十几个 Electron 进程、吃掉上 GB 内存。
            const keepOpen = pooledScriptIds(pools);
            for (const { record } of usable) {
                if (!keepOpen.has(record.id)) sandbox.destroy(record.id);
            }
            session.report.done = true;
            scheduleSave();
            console.log('[LxMusic] probe latencies', `${pairs.length} pairs`, JSON.stringify(pools));
            const fills = [...pendingFills.values()];
            if (fills.length > 0) setTimeout(() => {
                for (const fill of fills) void fillCarriers(fill.platform, fill.nativeId, fill.song, fill.record);
            }, 300);
        })();
        return { id, report: session.report, finished };
    };

    /**
     * 取址内核：并发问脚本、分级超时、探链、择优，返回一个已探链通过的真实地址。
     * audio（播放）和 download（下载）共用这一套，避免两份逻辑漂移——下载之所以能用洛雪，
     * 正是因为这里拿到的是脚本解密后的可播放流，不是平台原始的加密文件。
     */
    const resolveAudio = async (song: FoliumSourceSong, quality: FoliumSourceAudioQuality) => {
        // 启动时的磁盘恢复还在跑就先等它：冷启动首播要能直接命中上次缓存的载体。
        await restored;
        const parsed = parseSongId(idOf(song));
        if (!parsed) throw new CatalogError('unsupported', 'not a song of this source');
        const wanted = QUALITY_TO_LX[quality] ?? '320k';
        const key = songKey(parsed.platform, parsed.nativeId);

        // 快路径：这一档的地址已经在预缓存里（首播时后台并发补齐过），不再问脚本——
        // 切档的等待就只在 RPC 往返上。缓存带 TTL，过期自动退回实时取流。
        // 从磁盘恢复的地址上次探测结果不作数：先探一次链，死的丢掉、退回实时取流，别把 502 交给播放器。
        const cached = getCarrier(parsed.platform, parsed.nativeId, wanted);
        if (cached) {
            if (cached.verified || await probeAudioUrl(cached.url)) {
                if (!cached.verified) {
                    cached.verified = true;
                    cached.at = Date.now();
                    scheduleSave();
                }
                log('serving from the pre-filled carrier cache', `${key} ${wanted}`);
                // 命中预填载体也算「这一档确实能出声」：能力表跟着记一笔，档位表就不会因为走了快路径而缺档。
                rememberCapability(parsed.platform, parsed.nativeId, cached.scriptId, wanted);
                return { parsed, wanted, key, url: cached.url, scriptId: cached.scriptId, scriptName: cached.scriptName, lxQuality: wanted };
            }
            // 磁盘上的地址已经失效：只丢这条地址，能力表里的「这一档能出声」照留——
            // 失效的是中转链接，不是脚本的能力。一并删掉会让音质页的档位表无端缩水，然后又要重新探测。
            log('a restored carrier went stale; resolving again', `${key} ${wanted}`);
            carriers.get(key)?.delete(wanted);
            scheduleSave();
        }

        const errors: string[] = [];
        // 第一轮：优选池；只有池里全军覆没才进第二轮——池外但探测确认可用（非前六）的脚本。
        // 探测判为无地址/超时、以及没测过/原文变了的脚本，两轮都不会被问。
        for (const round of ['pool', 'fallback'] as const) {
            let candidates = await enabledScriptsFor(parsed.platform, 'musicUrl', round);
            if (candidates.length === 0) {
                errors.push(`${round}: no enabled script serves ${parsed.platform}`);
                continue;
            }
            const info = buildMusicInfo(parsed.platform, parsed.nativeId, song);

            // 与探测共用同一份慢脚本/失败名单：
            //   1) 已知对这首歌失败的脚本直接跳过——刚报过授权失败/探链失败/超时的，不必再白等一次分级超时；
            //   2) 慢脚本排到队尾，快脚本先占满 lane 出结果；
            //   3) 被跳空的脚本在 TTL 内不再问，脚本原文一改（deserialize 时校验哈希）就恢复重试。
            const before = candidates.length;
            candidates = candidates.filter(candidate => !isFailureLive(key, candidate.script.id));
            if (candidates.length < before) log('skipped scripts with a live failure for this song', `${before - candidates.length} of ${before}`);
            candidates = [
            ...candidates.filter(candidate => !isSlowScript(candidate.script.id)),
            ...candidates.filter(candidate => isSlowScript(candidate.script.id)),
            ];
            if (candidates.length === 0) {
                errors.push(`${round}: every script failed for this song recently`);
                continue;
            }

            type Winner = { script: LxSandboxScript; record: LxScriptRecord; lxQuality: LxQuality; url: string };

            // 分级超时的「早返回」信号：谁先拿到用户选的精确档就先签发，不必等满 3s 让慢脚本拖住整批。
            // 这是「1.5s 先回归一次」的落地——快脚本通常 1~2s 出结果，一有可出声的精确档就返回；
            // 只有没有任何脚本命中精确档时，才等整批结束、按「精确档优先」挑最接近的一档。
            // 竞速用事件驱动而非固定定时器：比固定 1.5s 更激进（快脚本可能 0.5s 就好），且不会误截降档结果。
            let resolveEarly: ((winner: Winner) => void) | null = null;
            const earlyWinner = new Promise<Winner>(resolve => { resolveEarly = resolve; });

            // 并发问所有候选脚本：一家答「全部失败」不代表别家也不行，谁也不必串行等谁。
            // 严格按用户选的档：可用就用，不可用只往低退（挑最接近的），绝不偷偷升档。
            // 每个脚本独立记失败：成功清慢记录+清失败记忆，超时累加慢记录，明确失败记短期失败记忆。
            const attemptsPromise = mapLimitResult(candidates, AUDIO_CONCURRENCY, async ({ script, support }, index) => {
            const scriptHash = hashScriptCode(script.code);
            try {
                const known = capabilities.get(key)?.get(script.id)?.qualities;
                const available = known && known.size > 0 ? [...known] : support.qualities;
                const lxQuality = pickStrictLxQuality(wanted, available);
                if (!lxQuality) throw new CatalogError('unsupported', `${script.info.name} serves no usable quality`);
                // 关键点：取流与探测共用同一套分级超时（callTimeoutFor）：正常 3s、慢脚本 1.5s。
                // 绝不再用 sandbox.call 的默认 20 秒——那正是「点击后卡二十多秒」的根因。
                const timeoutMs = callTimeoutFor(script.id);
                const answer = await sandbox.call(script, {
                    source: parsed.platform,
                    action: 'musicUrl',
                    info: { type: lxQuality, musicInfo: info },
                }, timeoutMs);
                const url = checkedMediaUrl(answer);
                // 字面上就是本机或内网的当场报出来，不等到播放器来取流才 502。
                const target = new URL(url);
                const host = target.hostname.replace(/^\[|\]$/g, '');
                const reason = hostnameBlockReason(host);
                if (reason && !allow(host, Number(target.port || (target.protocol === 'https:' ? 443 : 80)))) {
                    throw new EgressBlockedError(reason, host);
                }
                // 地址格式对不代表能出声：中转挂了、域名不通、回的是网页——探不到就当这家失败。
                // 探链也分级（probeTimeoutFor）：坏中转不用等满，单 worker 的 call+probe 串行上限被压住。
                if (!await probeAudioUrl(url, probeTimeoutFor(script.id))) {
                    throw new CatalogError('unavailable', `the address from ${script.info.name} could not be probed`);
                }
                clearScriptFailures(script.id, key);
                rememberCapability(parsed.platform, parsed.nativeId, script.id, lxQuality);
                // 取到就存一份，切回这一档时直接命中；后台补档会再把其余档补齐。
                rememberCarrier(parsed.platform, parsed.nativeId, lxQuality, url, script.id, script.info.name);
                const value = { script, lxQuality, url };
                // 精确命中用户选的档：立刻报喜，让整批取流提前返回，不等慢脚本到 3s。
                // 降档结果不报——可能后面有脚本能给精确档，交给整批结束后的择优。
                if (lxQuality === wanted && resolveEarly) {
                    resolveEarly({ ...value, record: candidates[index].record });
                    log('early exact-quality winner returned', `${script.info.name} ${lxQuality}`);
                }
                return value;
            } catch (error) {
                const note = error instanceof Error ? error.message : String(error);
                // 超时累加慢脚本名单（下一轮探测/取流都排后+降超时）；
                // 所有失败都记短期记忆，TTL 内这首歌不再问这家（授权失败这类尤其该记）。
                if (note.includes('did not answer')) noteScriptTimeout(script.id);
                rememberFailure(script.id, key, scriptHash, note);
                throw error;
            }
            });

            // 早返回优先；否则等整批结束后按「精确档优先」挑最接近的。
            // 后台的 attemptsPromise 仍在跑完（写能力/失败/补档缓存），外层拿到的结果已经够签发。
            const early = await Promise.race([
            earlyWinner.then(winner => ({ winner, attempts: null as Awaited<typeof attemptsPromise> | null })),
            attemptsPromise.then(attempts => ({ winner: null as Winner | null, attempts })),
            ]);
            let winner: Winner;
            if (early.winner) {
            winner = early.winner;
            } else {
            const attempts = early.attempts ?? [];
            const winners: Winner[] = [];
            attempts.forEach((result, index) => {
                if (!result.ok) {
                    log('a script could not give audio; other scripts still had a chance', result.error);
                    return;
                }
                const candidate = candidates[index];
                winners.push({ ...result.value, record: candidate.record });
            });
            if (winners.length === 0) {
                const failure = attempts.find(result => !result.ok);
                errors.push(`${round}: ${failure && !failure.ok ? String(failure.error instanceof Error ? failure.error.message : failure.error) : 'no script could give audio'}`);
                continue;
            }
            // 各家都按「用户选的档」问，精确命中的排在前面；同档按脚本加入顺序（稳定排序）。
            // 不再按档位从高到低挑——那会把选了标准档的用户偷偷升到无损。
            winners.sort((a, b) => Number(b.lxQuality === wanted) - Number(a.lxQuality === wanted));
            winner = winners[0];
            }
            // 后台补齐这首歌其余档位（同一个精确 id），下次切档直接命中预缓存载体。
            // 与探测路径同一 300ms 错峰：winner 那一档已经 rememberCarrier、fillCarriers 里会跳过，
            // 剩下的走出口闸时和取址错开一小拍，别在同一瞬把闸占满。
            setTimeout(() => void fillCarriers(parsed.platform, parsed.nativeId, song, winner.record), 300);
            return { parsed, wanted, key, url: winner.url, scriptId: winner.script.id, scriptName: winner.script.info.name, lxQuality: winner.lxQuality };
        }
        if (errors.length > 0 && errors.every(message => message.includes('no enabled script serves'))) {
            throw new CatalogError('unsupported', `no enabled script serves ${parsed.platform}`);
        }
        throw new CatalogError('unavailable', errors.join('; ') || 'no script could give audio');
    };

    const handlers: Record<string, (...args: never[]) => Promise<unknown>> = {
        state: () => publicState(),
        scriptBundles: async () => BUILTIN_SCRIPT_BUNDLES,

        /**
         * 窗口预热：把启用脚本的隐藏沙箱窗口提前并发开好（load 会建窗口、注入运行环境、跑一遍脚本）。
         * 这样首播/探测就不必等首次开窗口的串行开销。已经开着的窗口 load 会直接复用，重复调用是安全的。
         */
        async warmup() {
            await restored;
            const state = await library.state();
            // 只预热优选池里的脚本：预热所有启用脚本会给十几个非池脚本各开一个隐藏窗口，
            // 探测结束后又得关掉，白吃内存。池还没测出来时不开，等探测自己开。
            const keep = pooledScriptIds(pools);
            const enabled = state.enabled.filter(record => keep.has(record.id) && Object.keys(record.sources).length > 0);
            const opened = await mapLimit(enabled, SCRIPT_CONCURRENCY, async (record) => {
                try {
                    await sandbox.load(await sandboxScript(record));
                    return true;
                } catch (error) {
                    log('a script window could not be warmed up', error);
                    return null;
                }
            });
            return { warmed: opened.filter(Boolean).length, total: enabled.length };
        },

        async importScript() {
            const file = await api.dialog.pickFile({ filters: [{ name: 'LX Music source', extensions: ['js', 'json', 'txt'] }] });
            if (!file) return null;
            let raw: string;
            try {
                if ((await fs.promises.stat(file)).size > MAX_SCRIPT_BYTES * 2) throw new LxImportError('too-large');
                raw = await fs.promises.readFile(file, 'utf8');
            } catch (error) {
                throw error instanceof LxImportError ? error : new LxImportError('unreadable');
            }
            return importScriptText(raw, path.basename(file).slice(0, 120));
        },

        /** 「从链接导入」：地址 →（GitHub 可走镜像）下载 → 与选文件同一条入库路径。 */
        async importScriptFromUrl(address: unknown, mirror: unknown) {
            const url = parseScriptAddress(address);
            const raw = await downloadScriptText(downloadAddressFor(url, mirror === true));
            // 文件名只是给人看的：地址的最后一段，解不出来的百分号编码就原样留着。
            const last = url.pathname.split('/').filter(Boolean).pop() ?? '';
            let name = last;
            try {
                name = decodeURIComponent(last);
            } catch { /* 留原样 */ }
            return importScriptText(raw, (name || 'script.js').slice(0, 120));
        },

        /**
         * 一键导入脚本库：网页 / GitHub 仓库地址 → 提取脚本链接 → 同名替换新脚本 → 自动跑一次探测。
         */
        async importScriptBundle(address: unknown, mirror: unknown) {
            await restored;
            const url = parseScriptAddress(address);
            const timing = { pageMs: 0, downloadMs: 0, importMs: 0, scriptMs: 0, probeMs: 0 };
            const pageStart = Date.now();
            const readUrl = libraryReadUrl(url.href);
            let page = '';
            let pageError = '';
            for (const address of bundleDownloadUrls(readUrl, mirror === true)) {
                try { page = await downloadScriptText(address, 8_000); break; }
                catch (error) { pageError = error instanceof Error ? error.message : String(error); }
            }
            if (!page) throw new CatalogError('unavailable', `could not read the library page: ${pageError}`);
            timing.pageMs = Date.now() - pageStart;
            const links = extractScriptUrls(page);
            if (links.length === 0) throw new CatalogError('unavailable', 'no script links found in the library page');
            const summary = { found: links.length, imported: 0, updated: 0, skipped: 0, failed: [] as Array<{ url: string; reason: string; ms?: number }> };

            // 下载彼此独立，并发拿；入库/沙箱初始化仍串行——脚本库状态是一份共享缓存，不能并发写。
            const downloadStart = Date.now();
            const fetched = await mapLimit(links, SCRIPT_CONCURRENCY, async link => {
                let lastError = '';
                for (const address of bundleDownloadUrls(link, mirror === true)) {
                    try {
                        // 单个镜像 8 秒还不回就换下一个，不让一家镜像卡住整批。
                        return { link, raw: await downloadScriptText(address, 8_000), error: null as string | null };
                    } catch (error) {
                        lastError = error instanceof Error ? error.message.slice(0, 160) : String(error);
                    }
                }
                return { link, raw: null, error: lastError };
            });
            timing.downloadMs = Date.now() - downloadStart;

            for (const maybe of fetched) {
                const item = maybe ?? { link: '', raw: null, error: 'download worker failed' };
                const importStart = Date.now();
                try {
                    if (item.error || item.raw === null) throw new Error(item.error ?? 'download failed');
                    const fileName = item.link.split('/').filter(Boolean).pop()?.split('?')[0] || 'script.js';
                    const result = await importBundleScript(item.raw, fileName, scriptFallbackName(item.link));
                    if (result.updated) summary.updated += 1;
                    else summary.imported += 1;
                    sandbox.destroy(result.id);
                } catch (error) {
                    // 一条脚本坏了不挡住整批；具体原因与耗时留给界面显示。
                    summary.failed.push({ url: item.link, reason: error instanceof Error ? error.message.slice(0, 160) : String(error), ms: Date.now() - importStart });
                } finally {
                    timing.importMs += Date.now() - importStart;
                }
            }
            timing.scriptMs = timing.downloadMs + timing.importMs;
            let report: ProbeReport | null = null;
            if (summary.imported + summary.updated > 0) {
                // 导入阶段为每个候选脚本开过隐藏窗口；探测只需要给最终留在库里的脚本重开，
                // 先把这批临时窗口全关掉，否则任务管理器里会堆出十几个 Electron 进程。
                sandbox.destroy();
                latencies = new Map();
                pools = {};
                const probeStart = Date.now();
                const started = await startProbe();
                await started.finished;
                timing.probeMs = Date.now() - probeStart;
                report = snapshotProbe(started.report);
            }
            // 探测结果拿到手后把剩下的隐藏窗口也关掉：一键导入不该在任务管理器里留一排 Electron。
            // 延后 2 秒，等探测排队的补档任务跑完，免得关了又被重新打开。
            setTimeout(() => sandbox.destroy(), 2_000);
            console.log('[LxMusic] bundle import timing', JSON.stringify({ links: links.length, ...timing }));
            return { ...summary, report, timings: timing };
        },

        async selectScript(id: unknown) {
            // 多脚本并存：选「主脚本」（榜单、默认那家）不再关掉别的窗口。
            await library.select(String(id));
            return publicState();
        },

        async removeScript(id: unknown) {
            const target = String(id);
            if (await library.remove(target)) sandbox.destroy(target);
            if (lastAudio?.scriptId === target) lastAudio = null;
            // 脚本没了，它出过声的能力记录不能再用来给别的脚本择优。
            clearSongCaches();
            return publicState();
        },

        /** 改一个脚本的用法（启用 / 只用于匹配 / 停用）。切到非启用时顺手关掉它的窗口。 */
        async setScriptState(id: unknown, next: unknown) {
            const target = String(id);
            if (!isLxScriptState(next)) throw new CatalogError('unsupported', 'unknown script state');
            if (await library.setState(target, next) && next !== 'enabled') {
                sandbox.destroy(target);
                if (lastAudio?.scriptId === target) lastAudio = null;
                clearSongCaches();
            }
            return publicState();
        },

        /**
         * 渐进式探测（管理页用）：立即回 { id, report }，report 里每格先标 pending，
         * 再由 probeStatus(id) 轮询取回填后的快照。byId 先出、search/lyric 后台补，不互相拖。
         */
        async probeStart() {
            const started = await startProbe();
            return { id: started.id, report: snapshotProbe(started.report) };
        },

        /** 取一次探测会话的当前快照；id 不存在回 null（会话只留最近几次）。 */
        async probeStatus(id: unknown) {
            const session = probeSessions.get(String(id));
            return session ? snapshotProbe(session.report) : null;
        },

        /**
         * 兼容旧调用：启动探测并等到全部诊断回填完，一次性返回完整报告。
         * 管理页已改用 probeStart + probeStatus；CDP / 单测仍走这条，语义与旧版一致。
         */
        async probeScripts() {
            const started = await startProbe();
            await started.finished;
            return snapshotProbe(started.report);
        },

        async setPlatform(platform: unknown) {
            // `all`：四家一起搜；具体的平台键：只搜那一家（榜单也用它）。
            if (platform === 'all') await library.setSearchAll(true);
            else if (isLxPlatform(platform)) {
                await library.setSearchAll(false);
                await library.setPlatform(platform);
            }
            return publicState();
        },

        async catalog(operation: unknown, params: unknown) {
            const input = params && typeof params === 'object' ? params as Record<string, unknown> : {};
            const limit = Math.min(Math.max(Math.trunc(Number(input.limit)) || 30, 1), MAX_PAGE);
            const offset = Math.max(Math.trunc(Number(input.offset)) || 0, 0);
            const id = typeof input.id === 'string' ? input.id : '';
            // 没有任何「启用」脚本时什么都不请求：全停用了就当这家音源没配好（client 的 getAvailability 也这么答）。
            // `platforms` 已经是启用脚本声明平台的并集，三态在这里天然生效。
            const { platform, platforms, searchAll, enabled } = await library.state();
            if (enabled.length === 0) throw new CatalogError('unavailable', 'no enabled script');
            if (operation === 'tracks') return catalog.tracks(id, limit, offset);
            if (operation === 'song') return catalog.song(id);
            const query = typeof input.query === 'string' ? input.query.trim().slice(0, 200) : '';
            if (operation === 'charts') {
                if (!platform) throw new CatalogError('unavailable', 'no platform for charts');
                return catalog.charts(platform);
            }
            if (!query) return { items: [], hasMore: false };
            // 搜索默认四家一起（脚本支持的那几家）；单家模式仍按选中的那家。
            if (operation === 'searchSongs') {
                if (searchAll) return catalog.searchSongsAll(platforms, query, limit, offset);
                if (!platform) throw new CatalogError('unavailable', 'no platform to search');
                return catalog.searchSongs(platform, query, limit, offset);
            }
            if (!platform) throw new CatalogError('unavailable', 'no platform to search');
            if (operation === 'searchPlaylists') return catalog.searchPlaylists(platform, query, limit, offset);
            if (operation === 'searchAlbums') return catalog.searchAlbums(platform, query, limit, offset);
            throw new CatalogError('unsupported', `unknown operation ${String(operation)}`);
        },


        /**
         * 下载选档前的探测：和播放一样并发问所有脚本、探链，返回这首歌「实测能出声」的档位。
         * 下载要的是完整文件，所以必须探过链再让用户选档——不选脚本声明的、不选没探通过的。
         * 探测顺手写进能力/载体缓存，紧接着的 download 会命中缓存、取链很快。
         */
        async downloadQualities(song: FoliumSourceSong) {
            await restored;
            const parsed = parseSongId(idOf(song));
            if (!parsed) throw new CatalogError('unsupported', 'not a song of this source');
            return probeAllQualities(parsed.platform, parsed.nativeId, song);
        },

        /**
         * 音质页要的「当前这首歌实测能出声的全部档」：拿 main 记着的那首歌再全档实调一遍。
         * 参数是宿主给的载体 id（形如 `kg:xxxx`，也可能只有原生 id）：预取会把「最近一次」换成下一首，
         * 所以按 id 在最近几首里挑，别拿别人的歌去测。挑不到就退回最近一次。
         * 已经测满四档、或者同一首歌正在测，直接回当前已知的档，不重复开工。
         */
        async measureAudioQualities(songId?: unknown) {
            await restored;
            const hint = typeof songId === 'string' ? songId : '';
            const current = (hint ? recentForId(hint) : null) ?? lastAudio;
            if (!current) return { qualities: [], measuring: false };
            const key = songKey(current.platform, current.nativeId);
            const known = hostQualitiesOf(current);
            if (known.length >= LX_QUALITIES.length || measuring.has(key)) {
                return { qualities: known, measuring: measuring.has(key) };
            }
            measuring.add(key);
            try {
                return { qualities: await probeAllQualities(current.platform, current.nativeId, current.song), measuring: false };
            } finally {
                measuring.delete(key);
            }
        },

        /**
         * 播放：取址内核 + 签发 folia-mod:// 流地址（带 Range 转发，播放器边下边播）。
         */
        async audio(song: FoliumSourceSong, quality: FoliumSourceAudioQuality) {
            const { parsed, url, scriptId, scriptName, lxQuality } = await resolveAudio(song, quality);
            const token = crypto.randomBytes(18).toString('base64url');
            const expiresAt = Date.now() + STREAM_TTL_MS;
            streams.set(token, { url, expiresAt });
            while (streams.size > MAX_STREAMS) streams.delete(streams.keys().next().value as string);
            lastAudio = {
                scriptId, scriptName, platform: parsed.platform, nativeId: parsed.nativeId,
                quality: LX_TO_QUALITY[lxQuality], song,
            };
            const key = songKey(parsed.platform, parsed.nativeId);
            recentAudio.delete(key);
            recentAudio.set(key, lastAudio);
            while (recentAudio.size > RECENT_AUDIO_LIMIT) recentAudio.delete(recentAudio.keys().next().value as string);
            return {
                url: `${api.media.url('stream', `${parsed.platform}/${lxQuality}/${encodeURIComponent(parsed.nativeId)}`)}?once=${token}`,
                quality: LX_TO_QUALITY[lxQuality],
                expiresAt,
                viaScriptId: scriptId,
            };
        },

        /**
         * 下载：取址内核 + 签发独立的 folia-mod:// 下载地址（主进程 net.fetch 全量读，支持 Range 续传）。
         * 返回元信息，渲染层据此弹保存对话框、把 URL 交给主进程下载器。
         */
        async download(song: FoliumSourceSong, quality: FoliumSourceAudioQuality) {
            const { parsed, url, scriptId, scriptName, lxQuality } = await resolveAudio(song, quality);
            const token = crypto.randomBytes(18).toString('base64url');
            const expiresAt = Date.now() + DOWNLOAD_TTL_MS;
            const qualityLabel = LX_TO_QUALITY[lxQuality];
            // 渲染层传来的是 UI 的 SongResult（name），模组自己的类型是 title；两者都认。
            const title = song.title || (song as unknown as { name?: string }).name || 'track';
            const artistNames = song.artists.map(a => a.name).filter(Boolean).join(', ');
            const fileName = `${sanitizeFileName(`${title}${artistNames ? ` - ${artistNames}` : ''}`)}.${extensionOfUrl(url)}`;
            downloads.set(token, { url, expiresAt, fileName, platform: parsed.platform, quality: qualityLabel });
            while (downloads.size > MAX_DOWNLOADS) downloads.delete(downloads.keys().next().value as string);
            return {
                url: `${api.media.url('download', `${parsed.platform}/${lxQuality}/${encodeURIComponent(parsed.nativeId)}`)}?once=${token}`,
                fileName,
                quality: qualityLabel,
                viaScriptId: scriptId,
                viaScriptName: scriptName,
                expiresAt,
            };
        },

        async lyric(song: FoliumSourceSong) {
            const parsed = parseSongId(idOf(song));
            if (!parsed) return null;
            const state = await library.state();
            // 一条启用脚本都没有时不联网，公开接口的歌词也不取。
            if (state.enabled.length === 0) return null;
            // 脚本声明了 lyric 的用脚本的（酷狗、QQ 只有这条路），依次试；都答不上再退回公开接口。
            const text = (value: unknown) => (typeof value === 'string' && value.trim() ? value.slice(0, 1_000_000) : '');
            for (const { script } of await enabledScriptsFor(parsed.platform, 'lyric')) {
                try {
                    const answer = await sandbox.call(script, {
                        source: parsed.platform,
                        action: 'lyric',
                        info: { type: null, musicInfo: buildMusicInfo(parsed.platform, parsed.nativeId, song) },
                    }) as { lyric?: unknown; tlyric?: unknown; rlyric?: unknown } | null;
                    if (answer && text(answer.lyric)) {
                        return {
                            lyric: text(answer.lyric),
                            ...(text(answer.tlyric) ? { translation: text(answer.tlyric) } : {}),
                            ...(text(answer.rlyric) ? { romanization: text(answer.rlyric) } : {}),
                        };
                    }
                } catch (error) {
                    log('a script gave no lyric; trying the next', error);
                }
            }
            return catalog.lyric(song.id);
        },
    };

    for (const [name, handler] of Object.entries(handlers)) {
        api.rpc.handle(name, async (...args: unknown[]): Promise<RpcResult<unknown>> => {
            try {
                return { ok: true, data: await handler(...args as never[]) };
            } catch (error) {
                return failure(error);
            }
        });
    }

    // 宿主只把 GET 交过来。失败不带正文：调用方会把收到的正文当成这首歌的音频存起来。
    const CORS = { 'access-control-allow-origin': '*' };
    const MAX_STREAM_BYTES = LIMITS.maxStreamBytes;
    // 正在转发的音频流，和各自最近一次被读的时刻。
    const forwarding = new Map<Readable, number>();
    // 下载流独立额度：下载不能挤掉正在播放的流，也不被播放占满。
    const downloadForwarding = new Map<Readable, number>();
    const MAX_DOWNLOAD_STREAMS = 4;
    api.media.serve('stream', async (read) => {
        const entry = streams.get(Object.hasOwn(read.query, 'once') ? read.query.once : '');
        if (!entry || entry.expiresAt < Date.now()) return { status: 410, headers: CORS, body: '' };
        try {
            const answer = await audioEgress.open({
                url: entry.url,
                headers: { 'accept-encoding': 'identity', ...(read.range ? { range: read.range } : {}) },
                timeoutMs: 20_000,
            });
            const type = (answer.headers['content-type'] ?? '').split(';')[0].trim().toLowerCase();
            const length = Number(answer.headers['content-length']);
            // 取不到的歌有的平台回一张网页（200）：那不是音频。判定和签发前的探测用同一套；大得离谱的也不要。
            if ((answer.statusCode !== 200 && answer.statusCode !== 206) || !isAudioMediaType(answer.headers['content-type'] ?? '') || (Number.isFinite(length) && length > MAX_STREAM_BYTES)) {
                answer.stream.destroy();
                return { status: answer.statusCode === 416 ? 416 : 502, headers: CORS, body: '' };
            }
            const headers: Record<string, string> = {
                ...CORS, 'content-type': type || 'application/octet-stream', 'accept-ranges': 'bytes', 'x-content-type-options': 'nosniff',
            };
            for (const name of ['content-length', 'content-range']) {
                if (answer.headers[name]) headers[name] = answer.headers[name];
            }
            // 满了就关掉最久没人读的那条：正在放的那首一直有人读，被丢下的（播放器没告诉我们它不要了的）才会排到最前。
            while (forwarding.size >= LIMITS.maxStreams) {
                const [stale] = [...forwarding.entries()].reduce((oldest, each) => (each[1] < oldest[1] ? each : oldest));
                forwarding.delete(stale);
                stale.destroy(new Error('too many audio streams at once'));
            }
            const body = guardStream(answer.stream, {
                maxBytes: MAX_STREAM_BYTES,
                idleMs: LIMITS.streamIdleMs,
                onRead: () => { forwarding.set(body, performance.now()); },
                onClose: (reason) => {
                    forwarding.delete(body);
                    if (reason === 'idle' || reason === 'too-large') log(`audio stream cut (${reason})`);
                },
            });
            forwarding.set(body, performance.now());
            return { status: answer.statusCode, headers, body };
        } catch (error) {
            log('audio stream failed', error instanceof EgressBlockedError ? error.message : error);
            // 太快了的让播放器稍后再来，别的照取不到算。
            return { status: error instanceof RateLimitedError ? 429 : 502, headers: CORS, body: '' };
        }
    });

    // 下载：和播放流共用 audioEgress 的安全与限流，但 token/额度/过期都独立。
    // 主进程下载器用 net.fetch 读这个路由，带 Range 实现断点续传；字节不经过渲染层。
    api.media.serve('download', async (read) => {
        const token = Object.hasOwn(read.query, 'once') ? read.query.once : '';
        const entry = downloads.get(token);
        if (!entry || entry.expiresAt < Date.now()) return { status: 410, headers: CORS, body: '' };
        try {
            const answer = await audioEgress.open({
                url: entry.url,
                headers: { 'accept-encoding': 'identity', ...(read.range ? { range: read.range } : {}) },
                timeoutMs: 30_000,
            });
            // 206 是续传的部分内容，200 是整首；其它状态不当音频。
            if (answer.statusCode !== 200 && answer.statusCode !== 206) {
                answer.stream.destroy();
                return { status: answer.statusCode === 416 ? 416 : 502, headers: CORS, body: '' };
            }
            const type = (answer.headers['content-type'] ?? '').split(';')[0].trim().toLowerCase();
            const encoded = encodeURIComponent(entry.fileName);
            const headers: Record<string, string> = {
                ...CORS,
                'content-type': type || 'application/octet-stream',
                'accept-ranges': 'bytes',
                'x-content-type-options': 'nosniff',
                'content-disposition': `attachment; filename="${encoded.replace(/["%]/g, '')}"; filename*=UTF-8''${encoded}`,
            };
            for (const name of ['content-length', 'content-range', 'etag']) {
                if (answer.headers[name]) headers[name] = answer.headers[name];
            }
            while (downloadForwarding.size >= MAX_DOWNLOAD_STREAMS) {
                const [stale] = [...downloadForwarding.entries()].reduce((oldest, each) => (each[1] < oldest[1] ? each : oldest));
                downloadForwarding.delete(stale);
                stale.destroy(new Error('too many download streams at once'));
            }
            const body = guardStream(answer.stream, {
                maxBytes: MAX_STREAM_BYTES,
                idleMs: 120_000,
                onRead: () => { downloadForwarding.set(body, performance.now()); },
                onClose: (reason) => {
                    downloadForwarding.delete(body);
                    if (reason === 'idle' || reason === 'too-large') log(`download stream cut (${reason})`);
                },
            });
            downloadForwarding.set(body, performance.now());
            return { status: answer.statusCode, headers, body };
        } catch (error) {
            log('download stream failed', error instanceof EgressBlockedError ? error.message : error);
            return { status: error instanceof RateLimitedError ? 429 : 502, headers: CORS, body: '' };
        }
    });
}
