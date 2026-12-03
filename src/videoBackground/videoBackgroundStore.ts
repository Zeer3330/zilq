import { create } from 'zustand';
import type { SongResult } from '../types';
import { omni } from '../services/onlineMusic/omni';
import type { OmniProviderId } from '../types/onlineMusic';
import { readStoredString, setStoredString } from '../stores/storagePrimitives';
import { BILI_SOURCE, candidatesOf, mvIdOf, parseMvId, qualityHeightOf } from './mvSources';
import {
    cacheSpecOf,
    clampBlur,
    clampCacheLimit,
    clampOffset,
    clampOpacity,
    loadSettings,
    persistSetting,
    type VideoBackgroundSettings,
} from './videoBackgroundSettings';

// src/videoBackground/videoBackgroundStore.ts
// 「视频背景」的唯一状态源：设置值（落 localStorage）+ 当前这首歌解析出来的 MV（运行时，不落盘）。
// 解析走主进程（window.electron.videoBackground），拿回来的是本地代理地址，页面直接放进 <video>。
//
// @note 外观导入导出（D511）不接这份设置：视频背景只画在主窗口的播放页，OBS 页面和 web 版都看不到，
// 进配置码只会让别人的码里多一份用不上的值。内置化（2026-11-30，P2）时定的。

export type VideoBackgroundPhase = 'idle' | 'searching' | 'ready' | 'failed';

export interface MvStatus {
    phase: VideoBackgroundPhase;
    /** 来源限定的 MV id：`bili:BV…` 或 `source:id`。 */
    bvid: string;
    /** 正在放的来源（挑片页签的 id）。 */
    source: string;
    title: string;
    author: string;
    cover: string;
    url: string;
    durationSec: number;
    /** durl 兜底（含音轨）时为 true，播放必须静音。 */
    muted: boolean;
    fromCache: boolean;
    error: string;
}

const EMPTY_STATUS: MvStatus = {
    phase: 'idle',
    bvid: '',
    source: BILI_SOURCE,
    title: '',
    author: '',
    cover: '',
    url: '',
    durationSec: 0,
    muted: false,
    fromCache: false,
    error: '',
};

/** 一首歌的解析身份：id 优先，没有就用歌名 + 歌手。 */
export const songKeyOf = (song: SongResult | null | undefined) => {
    if (!song) return '';
    const artist = (song.artists || []).map((item) => item.name).filter(Boolean).join(' / ');
    return `${song.id}|${song.name}|${artist}`;
};

const artistOf = (song: SongResult) => (song.artists || []).map((item) => item.name).filter(Boolean).join(' / ');

type Bridge = NonNullable<Window['electron']>['videoBackground'];

const bridge = (): Bridge | null => (
    typeof window === 'undefined' ? null : (window.electron?.videoBackground ?? null)
);

export interface VideoBackgroundState extends VideoBackgroundSettings {
    status: MvStatus;
    /** 当前解析对应的歌；切歌后旧请求的返回按它丢弃。 */
    activeSongKey: string;
    /** 最近一次解析/搜索带回来的候选，挑片面板直接列它。 */
    candidates: VideoBackgroundCandidate[];
    /** 挑片面板开着没有。 */
    pickerOpen: boolean;
    /** 挑片面板当前页签的来源 id。 */
    pickerSource: string;
    /** 这首歌上一次手选的 MV（`source:id`，老值是裸 BV），下次换到这首直接用。 */
    pinned: Record<string, string>;
    /** pin 对应 MV 的展示信息；重启后不把标题写成 hash。 */
    mvMeta: Record<string, MvMeta>;
    /** 小窗左上角，屏幕坐标；没拖过时是 null，由窗口自己找位置。 */
    windowPos: { x: number; y: number } | null;
    /** B 站账号状态；没问过是 null。 */
    account: VideoBackgroundAccount | null;
    /** 扫码登录面板开着没有。 */
    loginOpen: boolean;
    setSetting: <K extends keyof VideoBackgroundSettings>(key: K, value: VideoBackgroundSettings[K]) => void;
    /** 解析这首歌的 MV。同一首已经在放就什么都不做；force 用于「换一个视频」后重取。 */
    resolveForSong: (song: SongResult | null, options?: { force?: boolean; bvid?: string; ignorePin?: boolean }) => Promise<void>;
    /** 自由搜索候选（挑片面板里的输入框），只出列表不取流；source 决定搜哪个页签。 */
    searchCandidates: (keyword: string, song: SongResult | null, source?: string) => Promise<void>;
    /** 用户点了一条候选：记住它（按这首），并立刻换过去。 */
    pickCandidate: (bvid: string, song: SongResult | null) => Promise<void>;
    /**
     * 画面出不来（取流 403、地址过期、解码失败）：同一条视频重取一次地址。
     * `url` 是出错的那个地址，对不上当前状态就当过期事件丢掉；`code` 是 MediaError.code。
     */
    retryPlayback: (song: SongResult | null, url: string, code?: number) => Promise<void>;
    /** 忘掉这首歌的手选（下次重新自动挑）。 */
    forgetPin: (song: SongResult | null) => void;
    setPickerOpen: (open: boolean) => void;
    setPickerSource: (source: string) => void;
    setWindowPos: (pos: { x: number; y: number }) => void;
    setLoginOpen: (open: boolean) => void;
    /** 问一次登录态（设置页、登录面板打开时）。 */
    refreshAccount: () => Promise<void>;
    /** 粘贴的 cookie 存起来并确认。 */
    saveCookie: (cookie: string) => Promise<void>;
    logout: () => Promise<void>;
    /** 停用：清掉状态，避免残留一个还在播的地址。 */
    clear: () => void;
}

const PINNED_KEY = 'folia_video_background_pinned';
// 手选 MV 的标题/封面/时长：ID 是短串，重启后不靠再搜一次就能把「正在放」写对。
const MV_META_KEY = 'folia_video_background_mv_meta';
const WINDOW_POS_KEY = 'folia_video_background_window_pos';

type MvMeta = Pick<VideoBackgroundCandidate, 'title' | 'author' | 'cover' | 'durationSec'>;

const readPinned = (): Record<string, string> => {
    const raw = readStoredString(PINNED_KEY);
    if (!raw) return {};
    try {
        const parsed = JSON.parse(raw) as unknown;
        if (!parsed || typeof parsed !== 'object') return {};
        return Object.fromEntries(
            Object.entries(parsed as Record<string, unknown>).filter(([, value]) => typeof value === 'string' && value),
        ) as Record<string, string>;
    } catch {
        return {};
    }
};

const readMvMeta = (): Record<string, MvMeta> => {
    const raw = readStoredString(MV_META_KEY);
    if (!raw) return {};
    try {
        const parsed = JSON.parse(raw) as unknown;
        if (!parsed || typeof parsed !== 'object') return {};
        return Object.fromEntries(Object.entries(parsed as Record<string, unknown>).filter(([, value]) => (
            value && typeof value === 'object' && typeof (value as MvMeta).title === 'string'
        ))) as Record<string, MvMeta>;
    } catch {
        return {};
    }
};

const readWindowPos = (): { x: number; y: number } | null => {
    const raw = readStoredString(WINDOW_POS_KEY);
    if (!raw) return null;
    try {
        const parsed = JSON.parse(raw) as { x?: unknown; y?: unknown };
        return typeof parsed.x === 'number' && typeof parsed.y === 'number' ? { x: parsed.x, y: parsed.y } : null;
    } catch {
        return null;
    }
};

const initial = loadSettings();
let requestSeq = 0;
// 切页签/连点搜索时，旧搜索的返回不能盖掉新页签的候选。
let searchSeq = 0;
// 同一条视频自动重取的记录：每个地址只重取一次，同一条视频最多换 3 次，免得放不出来的地址被反复请求。
// 单曲循环放很久时预算会过期重置，不然一次失败就整场不再重试。
let playbackRetry: { bvid: string; tried: Set<string>; at: number } = { bvid: '', tried: new Set(), at: 0 };
const PLAYBACK_RETRY_LIMIT = 3;
const PLAYBACK_RETRY_RESET_MS = 10 * 60 * 1000;
/** 能换地址解决的问题；1 是不支持的格式、3 解码失败、4 源不可用，这几种换地址也白搭。 */
const PLAYBACK_FATAL_CODES = new Set([1, 3, 4]);

export const useVideoBackgroundStore = create<VideoBackgroundState>((set, get) => ({
    ...initial,
    status: EMPTY_STATUS,
    activeSongKey: '',
    candidates: [],
    pickerOpen: false,
    pickerSource: BILI_SOURCE,
    pinned: typeof window === 'undefined' ? {} : readPinned(),
    mvMeta: typeof window === 'undefined' ? {} : readMvMeta(),
    windowPos: typeof window === 'undefined' ? null : readWindowPos(),
    account: null,
    loginOpen: false,

    setSetting: (key, value) => {
        // 数字类的先夹到范围内再落盘，界面拖过头也不会写进脏值。
        const normalized = key === 'opacity' ? clampOpacity(Number(value))
            : key === 'blurPx' ? clampBlur(Number(value))
                : key === 'offsetMs' ? clampOffset(Number(value))
                    : key === 'cacheLimitMb' ? clampCacheLimit(Number(value))
                        : value;
        set({ [key]: normalized } as unknown as Partial<VideoBackgroundState>);
        persistSetting(key, normalized as VideoBackgroundSettings[typeof key]);
    },

    resolveForSong: async (song, options = {}) => {
        const state = get();
        if (!song) {
            set({ status: EMPTY_STATUS, activeSongKey: '' });
            return;
        }
        const key = songKeyOf(song);
        if (!state.enabled) {
            set({ status: EMPTY_STATUS, activeSongKey: key });
            return;
        }
        // 这首歌上次手选过的 MV 优先（用户挑过就不要再自动挑一遍）。老的裸 BV 按 B 站读。
        let pinnedRaw = options.bvid || (options.ignorePin ? '' : state.pinned[key] || '');
        let pinned = pinnedRaw ? parseMvId(pinnedRaw) : null;
        // 音源后来被关掉：这条 pin 失效，回退到 B 站自动挑（和 omni 的「关掉的源不该被问」一致）。
        if (pinned && pinned.source !== BILI_SOURCE && !omni.isSourceSwitchedOn(pinned.source as OmniProviderId)) {
            pinnedRaw = '';
            pinned = null;
        }
        // 同一首已经在放（且不是强制重取）就不重复搜。
        if (!options.force && !pinnedRaw && state.activeSongKey === key && state.status.phase !== 'failed') return;

        const api = bridge();
        if (!api) {
            set({ status: { ...EMPTY_STATUS, phase: 'failed', error: 'no-bridge' }, activeSongKey: key });
            return;
        }

        const seq = ++requestSeq;
        set({ activeSongKey: key, status: { ...EMPTY_STATUS, phase: 'searching' } });

        // 手选的是音乐平台的 MV：音源在渲染层取直链，交主进程代理，页面只收本地地址。
        // 不走 B 站的搜索/缓存那套（本地缓存目前只认 BV）。
        if (pinned && pinned.source !== BILI_SOURCE) {
            try {
                const found = await omni.getProviderMvPlayUrl(
                    pinned.source as OmniProviderId,
                    pinned.id,
                    qualityHeightOf(state.quality),
                );
                if (!found) throw new Error('no-mv-url');
                const registered = await api.registerRemote({ url: found.url, headers: found.headers });
                if (seq !== requestSeq) return;
                if (!registered.ok || !registered.url) {
                    set({ status: { ...EMPTY_STATUS, phase: 'failed', error: registered.error || 'no-proxy' } });
                    return;
                }
                const picked = state.candidates.find(candidate => candidate.bvid === pinnedRaw) ?? state.mvMeta[pinnedRaw];
                set({
                    status: {
                        phase: 'ready',
                        bvid: pinnedRaw,
                        source: pinned.source,
                        title: picked?.title || pinned.id,
                        author: picked?.author || '',
                        cover: picked?.cover || '',
                        url: registered.url,
                        durationSec: picked?.durationSec || 0,
                        // 音乐平台的 MV 都是画面 + 声音的混流，作背景必须静音。
                        muted: true,
                        fromCache: false,
                        error: '',
                    },
                });
            } catch (error) {
                if (seq !== requestSeq) return;
                console.warn('[视频背景] 音源 MV 取流失败', error);
                set({ status: { ...EMPTY_STATUS, phase: 'failed', error: 'resolve-failed' } });
            }
            return;
        }

        try {
            const result = await api.resolve({
                title: song.name || '',
                artist: artistOf(song),
                durationMs: song.durationMs || 0,
                quality: state.quality,
                ignoreCase: state.ignoreCase,
                cacheMode: state.cacheMode,
                preferLocal: state.preferLocal,
                cacheLimitMb: state.cacheLimitMb,
                cacheSpec: cacheSpecOf(state),
                // 主进程只认裸 BV；pin 里的来源前缀在这里剥掉。
                bvid: pinned?.id || '',
            });
            // 切歌或又发了一次：这次结果已经过期。
            if (seq !== requestSeq) return;
            if (!result.ok || !result.video) {
                set({ status: { ...EMPTY_STATUS, phase: 'failed', error: result.error || 'no-video' } });
                return;
            }
            const video = result.video;
            const candidates = Array.isArray(result.candidates)
                ? result.candidates.map(candidate => ({ ...candidate, source: BILI_SOURCE, bvid: mvIdOf(BILI_SOURCE, candidate.bvid) }))
                : [];
            set({
                candidates,
                status: {
                    phase: 'ready',
                    bvid: mvIdOf(BILI_SOURCE, video.bvid),
                    source: BILI_SOURCE,
                    title: video.title,
                    author: video.author,
                    cover: video.cover,
                    url: video.url,
                    durationSec: video.durationSec,
                    muted: Boolean(video.muted),
                    fromCache: Boolean(video.fromCache),
                    error: '',
                },
            });
        } catch (error) {
            if (seq !== requestSeq) return;
            console.warn('[视频背景] 解析 MV 失败', error);
            set({ status: { ...EMPTY_STATUS, phase: 'failed', error: 'resolve-failed' } });
        }
    },

    searchCandidates: async (keyword, song, source = BILI_SOURCE) => {
        const seq = ++searchSeq;
        // 先清掉上一个来源/上一次搜索的候选：失败或切页签时不能留下能误点的旧条目。
        set({ candidates: [] });
        if (source === BILI_SOURCE) {
            const api = bridge();
            if (!api) return;
            try {
                const result = await api.search({
                    keyword,
                    title: song?.name || '',
                    artist: song ? artistOf(song) : '',
                    durationMs: song?.durationMs || 0,
                    ignoreCase: get().ignoreCase,
                });
                if (seq !== searchSeq) return;
                set({
                    candidates: Array.isArray(result.candidates)
                        ? result.candidates.map(candidate => ({ ...candidate, source: BILI_SOURCE, bvid: mvIdOf(BILI_SOURCE, candidate.bvid) }))
                        : [],
                });
            } catch (error) {
                console.warn('[视频背景] 搜索候选失败', error);
            }
            return;
        }

        // 音乐平台：omni 只搜列表不取流，取流等用户点了一条再做。
        const query = keyword.trim() || song?.name || '';
        if (!query) {
            if (seq === searchSeq) set({ candidates: [] });
            return;
        }
        try {
            const page = await omni.searchProviderMv(source as OmniProviderId, query, { limit: 20, offset: 0 });
            if (seq !== searchSeq) return;
            set({ candidates: candidatesOf(source, page.items, {
                title: song?.name || '',
                artist: song ? artistOf(song) : '',
                durationMs: song?.durationMs || 0,
                ignoreCase: get().ignoreCase,
            }) });
        } catch (error) {
            console.warn('[视频背景] 音源 MV 搜索失败', error);
            if (seq === searchSeq) set({ candidates: [] });
        }
    },

    pickCandidate: async (bvid, song) => {
        const state = get();
        const key = songKeyOf(song);
        if (key) {
            const next = { ...state.pinned, [key]: bvid };
            const picked = state.candidates.find(candidate => candidate.bvid === bvid);
            const nextMeta = picked
                ? {
                    ...state.mvMeta,
                    [bvid]: {
                        title: picked.title,
                        author: picked.author,
                        cover: picked.cover,
                        durationSec: picked.durationSec,
                    },
                }
                : state.mvMeta;
            set({ pinned: next, mvMeta: nextMeta, pickerSource: parseMvId(bvid).source });
            setStoredString(PINNED_KEY, JSON.stringify(next));
            if (picked) setStoredString(MV_META_KEY, JSON.stringify(nextMeta));
        }
        set({ pickerOpen: false });
        await get().resolveForSong(song, { force: true, bvid });
    },

    retryPlayback: async (song, url, code) => {
        const state = get();
        const status = state.status;
        if (!song || status.phase !== 'ready' || !status.bvid) return;
        // 报错的元素可能属于上一首、或者上一条地址（切歌、换片、重搜都会换 url）：
        // 对不上就丢掉，否则会把旧 MV 解析到新歌上，还把那次正常的解析挤掉。
        if (status.url !== url || songKeyOf(song) !== state.activeSongKey) return;
        // 本地缓存放不出来（格式/解码类）重取还是同一个文件：直接收摊，
        // 让用户去「完整设置」里删掉这条缓存；网络类可能是本地代理的 token 过期，重取一次就够。
        if (status.fromCache && PLAYBACK_FATAL_CODES.has(Number(code))) {
            console.warn('[视频背景] 本地缓存的视频无法播放', { bvid: status.bvid, code });
            set({ status: { ...status, phase: 'failed', error: 'cache-playback-failed' } });
            return;
        }
        const now = Date.now();
        if (playbackRetry.bvid !== status.bvid || now - playbackRetry.at > PLAYBACK_RETRY_RESET_MS) {
            playbackRetry = { bvid: status.bvid, tried: new Set(), at: now };
        }
        playbackRetry.at = now;
        // 这个地址已经重取过一次还放不出来，或者同一条视频换够了：别再请求了。
        if (playbackRetry.tried.has(url) || playbackRetry.tried.size >= PLAYBACK_RETRY_LIMIT) {
            // 格式/解码类（1 不支持、3 解码失败、4 源不可用）说明这条视频本身就放不出，标成失败让面板说清楚；
            // 网络类（2）和拿不到错误码的先不动，等下次换歌或手点重搜。
            if (PLAYBACK_FATAL_CODES.has(Number(code))) set({ status: { ...status, phase: 'failed', error: 'playback-failed' } });
            return;
        }
        playbackRetry.tried.add(url);
        console.warn('[视频背景] 画面出不来，重取一次地址', { bvid: status.bvid, code, tried: playbackRetry.tried.size });
        await get().resolveForSong(song, { force: true, bvid: status.bvid });
    },

    forgetPin: (song) => {
        const key = songKeyOf(song);
        if (!key) return;
        const next = { ...get().pinned };
        delete next[key];
        set({ pinned: next });
        setStoredString(PINNED_KEY, JSON.stringify(next));
    },

    setPickerOpen: (open) => set({ pickerOpen: open }),

    setPickerSource: (source) => set({ pickerSource: source }),

    setLoginOpen: (open) => set({ loginOpen: open }),

    refreshAccount: async () => {
        const api = bridge();
        if (!api) return;
        try {
            set({ account: await api.account() });
        } catch (error) {
            console.warn('[视频背景] 读 B 站账号状态失败', error);
        }
    },

    saveCookie: async (cookie) => {
        const api = bridge();
        if (!api) return;
        try {
            await api.saveCookie(cookie);
        } catch (error) {
            console.warn('[视频背景] 保存 B 站 cookie 失败', error);
        }
        await get().refreshAccount();
    },

    logout: async () => {
        const api = bridge();
        if (!api) return;
        try {
            await api.logout();
        } catch (error) {
            console.warn('[视频背景] 退出 B 站登录失败', error);
        }
        set({ account: { loggedIn: false, uname: '', vip: false, hasCookie: false } });
    },

    setWindowPos: (pos) => {
        set({ windowPos: pos });
        setStoredString(WINDOW_POS_KEY, JSON.stringify(pos));
    },

    clear: () => {
        requestSeq += 1;
        searchSeq += 1;
        set({ status: EMPTY_STATUS, activeSongKey: '', candidates: [] });
    },
}));
