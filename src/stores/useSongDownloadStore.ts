import { create } from 'zustand';
import type { LocalSong, LyricData, SongResult } from '../types';
import type { AudioQualityPreference } from '../types/onlineMusic';
import { downloadFileNameOf, registerDownloadedSong } from '../services/downloadedSongLibrary';
import { resolveSongCarrier } from '../services/onlineMusic/songCarrier';
import { planPlayback } from '../services/onlineMusic/playbackPlan';
import { officialSongOf } from '../services/onlineMusic/officialSongInfo';
import { getAudioCarrier } from '../utils/appPlaybackGuards';
import { canDownloadSong } from '../utils/songDownloadAvailability';
import { isSameSong, localSongIdentity, onlineSongIdentity } from '../utils/songIdentity';
import { getLocalSongs } from '../services/db';
import { useDownloadSettingsStore, pushDownloadConfig } from './useDownloadSettingsStore';

// src/stores/useSongDownloadStore.ts
// 歌曲下载：渲染层只发命令、收进度（字节流在主进程）。
// 下载统一走洛雪音源：它的脚本 musicUrl 给出的是解密后的可播放流，绕开了酷狗等平台下载下来的加密文件。
// 下载完成即完整入库（元数据+封面+歌词写进本地乐库），之后播放/看词按 id 直达本地、0 网络。

type RpcEnvelope<T> =
    | { ok: true; result: { ok: true; data: T } }
    | { ok: true; result: { ok: false; code: string; message: string } }
    | { ok: false; error?: string };

interface DownloadTicket {
    url: string;
    fileName: string;
    quality: string;
    viaScriptId: string;
    viaScriptName: string;
    expiresAt: number;
}

/** 与主进程推送的进度一致（electron/songDownload.cjs 的 publicState）。 */
export interface SongDownloadJob {
    id: string;
    /** preparing = 已点下载、正在解析洛雪载体/取链/取歌词（此时还没交给主进程）。 */
    state: 'preparing' | 'queued' | 'downloading' | 'paused' | 'done' | 'error' | 'canceled';
    /** 准备阶段还没算出 targetPath，用它显示歌名。 */
    title?: string;
    targetPath: string;
    received: number;
    expected: number;
    speed: number;
    error: string | null;
}

/** 下载可选的音质（洛雪四档，和 client 的 audioQualityLevels 一致）。 */
export const SONG_DOWNLOAD_QUALITIES: ReadonlyArray<{ value: AudioQualityPreference; label: string }> = [
    { value: 'standard', label: '标准 128k' },
    { value: 'high', label: '高品质 320k' },
    { value: 'lossless', label: '无损 FLAC' },
    { value: 'hires', label: 'Hi-Res' },
];

/** 一首歌的每个档位是独立任务：任务 id 带上档位，才不会互相顶掉进度和元数据。 */
export const downloadJobIdOf = (songId: string | number, quality: AudioQualityPreference): string => (
    `${songId}::${quality}`
);

const qualityLabelOf = (quality: AudioQualityPreference): string => (
    SONG_DOWNLOAD_QUALITIES.find(item => item.value === quality)?.label ?? quality
);

/** 批量下载里每首歌的结局：跳过没入队的，和入队之后下载失败的。 */
export type BatchDownloadOutcome =
    | 'already-downloaded'
    | 'no-source'
    | 'no-quality'
    | 'unsupported'
    | 'download-failed'
    | 'canceled';

export interface BatchDownloadEntry {
    title: string;
    outcome: BatchDownloadOutcome;
}

/** 一次批量下载的结果：要了几首、下成几首，其余逐条列出原因（跳过或失败）。 */
export interface BatchDownloadResult {
    requested: number;
    downloaded: number;
    entries: BatchDownloadEntry[];
    /** 用户中途按了「停止」：剩下的歌没处理，结果只统计已处理的。 */
    stopped?: boolean;
}

/** 正在跑的一批的进度，给常驻面板显示，也决定面板上的按钮。 */
export interface BatchDownloadProgress {
    requested: number;
    /** 已经过完准备（探测、入队或判定跳过）的首数。 */
    prepared: number;
    /** 入队过的任务总数（准备阶段还在涨）。 */
    queued: number;
    /** 已落地的任务数（下载完成 + 失败 + 取消）。 */
    settled: number;
    preparing: boolean;
    paused: boolean;
}

interface SongDownloadStore {
    /** 弹窗里待下载的歌；null 表示没开。 */
    pendingSong: SongResult | null;
    /** 一批跑完之后的结果，弹窗逐条报；null 表示没开。 */
    batchResult: BatchDownloadResult | null;
    /** 正在跑的那一批的进度（常驻面板）；null 表示没有批量在跑。 */
    batchProgress: BatchDownloadProgress | null;
    /** 弹窗打开时探测到的「实测可用」档位；null = 探测中，[] = 没有可用档。 */
    availableQualities: AudioQualityPreference[] | null;
    /** 探测失败的原因（没有脚本/网络问题），展示在弹窗里。 */
    qualitiesError: string | null;
    /** 本地库里已经下载过的档位 → 那条记录；只有点同名档位才问覆盖，不同档位直接下。 */
    downloadedQualities: Partial<Record<AudioQualityPreference, LocalSong>>;
    /** 正在等用户确认覆盖的档位；非 null 时弹窗问覆盖/取消。 */
    confirmingQuality: AudioQualityPreference | null;
    /** 查重命中的那条本地记录（confirmingQuality 对应的），弹窗展示用。 */
    duplicateLocal: LocalSong | null;
    /** 各下载任务的进度，key 是 `歌曲 id::档位`（同一首歌的不同档位并存）。 */
    jobs: Record<string, SongDownloadJob>;
    /** 最近一次错误提示。 */
    notice: string | null;
    openDialog: (song: SongResult) => void;
    closeDialog: () => void;
    /** 用户确认覆盖：清掉查重结果，继续探测取链，下载会替换本地那条。 */
    confirmOverwrite: () => Promise<void>;
    /** 取消覆盖：回到档位列表，让用户改选别的档位。 */
    cancelDuplicate: () => void;
    /**
     * 单首下载。`skipDuplicateCheck` 给批量用：查重已经由调用方按档位做过，
     * 不再走弹窗里那套「同名档位问覆盖」的状态。
     */
    requestDownload: (song: SongResult, quality: AudioQualityPreference, options?: { skipDuplicateCheck?: boolean }) => Promise<void>;
    /**
     * 批量下载：按用户选的档位入队，某首没这档就往下退一档；探链失败先重试，
     * 降到最低档仍取不到链、或本地已有这首的，都记进结果里跳过。
     * 入队的任务全部落地（下载完成 / 失败）之后，结果才交给弹窗。
     */
    downloadSongs: (songs: SongResult[], quality: AudioQualityPreference) => Promise<void>;
    /** 收起批量下载的结果弹窗。 */
    closeBatchResult: () => void;
    /** 暂停这一批：正在下的任务暂停，后面的歌也先不准备。 */
    pauseBatch: () => Promise<void>;
    /** 继续这一批。 */
    resumeBatch: () => Promise<void>;
    /** 停止这一批：入队但没下完的任务全部取消，然后出结果。 */
    stopBatch: () => Promise<void>;
    pause: (id: string) => Promise<void>;
    resume: (id: string) => Promise<void>;
    cancel: (id: string) => Promise<void>;
    /** 清空已完成的条目（只清 UI 列表，不动文件/乐库）。 */
    clearFinished: () => void;
    clearNotice: () => void;
    /** 订阅主进程进度（App 挂载时调一次，返回取消订阅）。 */
    subscribe: () => () => void;
}

const callLx = async <T,>(name: string, ...args: unknown[]): Promise<T> => {
    const electron = (window as unknown as { electron?: { mods?: { invokeModRpc: (mod: string, name: string, args: unknown[]) => Promise<unknown> } } }).electron;
    if (!electron?.mods) throw new Error('下载只在桌面版可用');
    const envelope = await electron.mods.invokeModRpc('lxmusic', name, args) as RpcEnvelope<T>;
    if (!envelope.ok) throw new Error(envelope.error ?? 'rpc failed');
    const inner = envelope.result;
    if (!inner.ok) throw new Error(inner.message || inner.code);
    return inner.data;
};

const electronOf = () => (window as unknown as {
    electron?: {
        startSongDownload: (id: string, url: string, path: string) => Promise<void>;
        pauseSongDownload: (id: string) => Promise<void>;
        resumeSongDownload: (id: string) => Promise<void>;
        cancelSongDownload: (id: string) => Promise<void>;
        configureSongDownloads?: (config: { maxConcurrent: number; retryCount: number }) => Promise<unknown>;
        listSongDownloads?: () => Promise<SongDownloadJob[]>;
        onSongDownloadProgress: (cb: (p: SongDownloadJob) => void) => () => void;
    };
}).electron;

/** 下载进行中的元数据（key = 任务 id = 歌曲 id::档位），完成时报入库用。 */
const pending = new Map<string, {
    /** 用户看到的那首（官方源身份），入库用它。 */
    song: SongResult;
    /** 实际下载载体（洛雪歌），取链/歌词用它。 */
    carrier: SongResult;
    ticket: DownloadTicket;
    lyrics: LyricData | null;
    quality: AudioQualityPreference;
    replaceLocalSongId?: string;
}>();
/** 弹窗打开时解析好的洛雪载体（key = 显示歌的 id；同一首歌各档位共用）。 */
const carriers = new Map<string, SongResult>();
/** 每次开/关弹窗递增，用来丢弃过期弹窗的探测与自动下载结果。 */
let dialogToken = 0;
/** 每个任务的请求代次：取消/重下时递增，用来丢弃过期的取链结果。 */
const requestToken = new Map<string, number>();
/** 查重确认覆盖后暂存的本地目标（key = 任务 id；不同档位各覆盖各的）。 */
const overwriteTargets = new Map<string, LocalSong>();

const omitJob = (jobs: Record<string, SongDownloadJob>, id: string): Record<string, SongDownloadJob> =>
    Object.fromEntries(Object.entries(jobs).filter(([key]) => key !== id));

/** 取歌词：下载时用洛雪官方源顺手拿到，一起入库；失败不影响下载。 */
const fetchLyricsForDownload = async (song: SongResult): Promise<LyricData | null> => {
    try {
        const { omni } = await import('../services/onlineMusic/omni');
        const result = await omni.getLyrics(song);
        return result.lyrics?.lines.length ? result.lyrics : null;
    } catch (error) {
        console.warn('[Download] lyric fetch failed; the song will be matched into the library without it', error);
        return null;
    }
};

/**
 * 把官方源（酷狗/网易/QQ）的歌换成洛雪的对应歌，作为下载载体。
 * 纯 id 换算、不联网；不是这三家或洛雪没配好时返回 null（调用方据此提示无法下载）。
 * 洛雪自己的歌直接返回自身。
 *
 * 「只走洛雪」这条不再是这个函数自己判断的：planPlayback 的 download 意图就只给洛雪，
 * 同一套规则也给预取用，不会出现「播放能换到别家、下载只认洛雪」这种只写在实现里的差异。
 */
const resolveDownloadCarrier = async (song: SongResult): Promise<SongResult | null> => {
    if (!canDownloadSong(song)) return null;
    const existing = getAudioCarrier(song);
    if (existing) return existing;
    const providerId = (song.sourceRef?.kind === 'online' ? song.sourceRef.providerId : null);
    if (providerId === 'lxmusic') return song;
    const plan = planPlayback(song, 'download');
    if (plan.carrierSources.length === 0) return null;
    const carrier = await resolveSongCarrier(song, { only: plan.carrierSources });
    return carrier ? getAudioCarrier(carrier.song) : null;
};

/** 按设置算出目标路径：下载目录 / [歌手/] 文件名。 */
const targetPathOf = (fileName: string, song: SongResult): string => {
    const { downloadDirectory, artistSubdir } = useDownloadSettingsStore.getState();
    const base = downloadDirectory.replace(/[\\/]+$/, '');
    const safeName = fileName.replace(/[<>:"/\\|?*\u0000-\u001F]/g, '_');
    const artist = song.artists[0]?.name.replace(/[<>:"/\\|?*\u0000-\u001F]/g, '_') || '';
    const parts = [base, artistSubdir && artist ? artist : '', safeName].filter(Boolean);
    // 桌面端都是 Windows；用反斜杠拼，主进程 fs 也认。
    return parts.join('\\');
};

/** 本地库里这首歌已经下载过的档位 → 那条记录；查重按「歌 + 档位」，不同档位不算重复。 */
const findDownloadedQualities = async (song: SongResult): Promise<Partial<Record<AudioQualityPreference, LocalSong>>> => {
    const identity = onlineSongIdentity(song);
    if (!identity.key) return {};
    try {
        const pairs: Array<[AudioQualityPreference, LocalSong]> = [];
        for (const entry of await getLocalSongs()) {
            // 只是同名同主唱不够：现场版和录音室版也是同一个粗键，靠 isSameSong 才分得开。
            if (entry.downloadQuality && isSameSong(localSongIdentity(entry), identity)) pairs.push([entry.downloadQuality, entry]);
        }
        return Object.fromEntries(pairs);
    } catch {
        return {}; // 查重读库失败不挡下载，按没有重复处理。
    }
};

/** 探测洛雪载体与实测可用档位（弹窗开着时才写回结果）。 */
const probeQualities = (song: SongResult, token: number): void => {
    void (async () => {
        try {
            const carrier = await resolveDownloadCarrier(song);
            if (token !== dialogToken) return;
            if (!carrier) {
                useSongDownloadStore.setState({ availableQualities: [], qualitiesError: '这首歌没有可用的洛雪下载载体（官方源 ID 无法对应）。' });
                return;
            }
            carriers.set(String(song.id), carrier);
            const qualities = await callLx<AudioQualityPreference[]>('downloadQualities', carrier);
            if (token !== dialogToken) return; // 弹窗已关/换了歌，丢弃过期结果。
            useSongDownloadStore.setState({ availableQualities: qualities });
        } catch (error) {
            if (token !== dialogToken) return;
            useSongDownloadStore.setState({ availableQualities: [], qualitiesError: error instanceof Error ? error.message : String(error) });
        }
    })();
};

/** 自动下载：探测可用档位后按设置里的勾选一次入队；已经下过的档位跳过，不再问覆盖。 */
const startAutoDownloads = async (song: SongResult, token: number): Promise<void> => {
    try {
        const carrier = carriers.get(String(song.id)) ?? await resolveDownloadCarrier(song);
        if (token !== dialogToken) return;
        if (!carrier) {
            useSongDownloadStore.setState({ notice: '这首歌没有可用的洛雪下载载体（官方源 ID 无法对应）。' });
            return;
        }
        carriers.set(String(song.id), carrier);
        const available = await callLx<AudioQualityPreference[]>('downloadQualities', carrier);
        if (token !== dialogToken) return;
        const { autoQualities } = useDownloadSettingsStore.getState();
        const downloaded = useSongDownloadStore.getState().downloadedQualities;
        const wanted = available.filter(quality => autoQualities.includes(quality) && !downloaded[quality]);
        if (wanted.length === 0) {
            useSongDownloadStore.setState({ notice: '自动下载：可用档位都已下载，或没有勾选这些档位。' });
            return;
        }
        useSongDownloadStore.setState({ notice: `已按自动下载设置开始：${wanted.map(qualityLabelOf).join('、')}` });
        await Promise.all(wanted.map(quality => useSongDownloadStore.getState().requestDownload(song, quality)));
    } catch (error) {
        if (token !== dialogToken) return;
        useSongDownloadStore.setState({ notice: error instanceof Error ? error.message : String(error) });
    }
};

/**
 * 批量下载时允许的档位，从用户选的那档往下排：选无损就按「无损 → 高品质 → 标准」试，
 * 哪一档这首真的能取到链就下哪一档（只降不升，选标准就只下标准）。
 */
const qualityLadderFrom = (wanted: AudioQualityPreference): AudioQualityPreference[] => {
    const at = SONG_DOWNLOAD_QUALITIES.findIndex(item => item.value === wanted);
    return SONG_DOWNLOAD_QUALITIES.slice(0, at + 1).map(item => item.value).reverse();
};

/**
 * 正在跑的一批：入队的任务 id → 歌名，加上已经判定掉的条目。
 * 一批的结局要等它入队的任务全部落地（下载完成 / 失败 / 取消）才算得出来，
 * 所以进度从主进程推回来时也往这里对一遍。
 */
let batchTask: {
    jobIds: Map<string, string>;
    entries: BatchDownloadEntry[];
    requested: number;
    downloaded: number;
    /** 已经过完准备（探测、入队或判定跳过）的首数。 */
    prepared: number;
    /** 入队过的任务总数。 */
    queued: number;
    /** 已落地的任务数。 */
    settled: number;
    /**
     * 还在逐首准备（探测、入队）中。准备没结束前不许结算：先入队的那几首很快下完时，
     * 队列表会短暂空着，一结算就会在整批还没跑完时把弹窗叫出来。
     */
    preparing: boolean;
    /** 用户在常驻面板上按了暂停：正在下的暂停，后面的歌也先不准备。 */
    paused: boolean;
    /** 用户按了停止：不再准备新歌，入队的任务全部取消。 */
    stopped: boolean;
    /** 暂停时停在准备循环里的协程，继续时把它们叫醒。 */
    resumeWaiters: Array<() => void>;
} | null = null;

/** 把这一批的进度交给常驻面板（面板自己订阅 batchProgress）。 */
const publishBatchProgress = (): void => {
    if (!batchTask) {
        useSongDownloadStore.setState({ batchProgress: null });
        return;
    }
    useSongDownloadStore.setState({
        batchProgress: {
            requested: batchTask.requested,
            prepared: batchTask.prepared,
            queued: batchTask.queued,
            settled: batchTask.settled,
            preparing: batchTask.preparing,
            paused: batchTask.paused,
        },
    });
};

/** 这一批的任务都结束了（或一开始就没有入队的）就把结果交给结果弹窗。 */
const settleBatch = (): void => {
    if (!batchTask || batchTask.preparing || batchTask.jobIds.size > 0) return;
    const { requested, downloaded, entries, stopped } = batchTask;
    batchTask = null;
    useSongDownloadStore.setState({
        batchResult: { requested, downloaded, entries, ...(stopped ? { stopped: true } : {}) },
        batchProgress: null,
    });
};

/** 这一批里的一个任务落了地：完成的计数，失败 / 取消的连歌名记进条目。 */
const settleBatchJob = (id: string, state: 'done' | 'error' | 'canceled'): void => {
    if (!batchTask) return;
    const title = batchTask.jobIds.get(id);
    if (title === undefined) return;
    batchTask.jobIds.delete(id);
    batchTask.settled += 1;
    if (state === 'done') batchTask.downloaded += 1;
    else batchTask.entries.push({ title, outcome: state === 'error' ? 'download-failed' : 'canceled' });
    publishBatchProgress();
    settleBatch();
};

/** 准备循环在每个协程里停下等暂停结束；停止时也直接放行，让循环自己退出。 */
const waitWhilePaused = (task: NonNullable<typeof batchTask>): Promise<void> => (
    task.paused && !task.stopped
        ? new Promise<void>(resolve => { task.resumeWaiters.push(resolve); })
        : Promise.resolve()
);

export const useSongDownloadStore = create<SongDownloadStore>((set, get) => ({
    pendingSong: null,
    availableQualities: null,
    qualitiesError: null,
    downloadedQualities: {},
    confirmingQuality: null,
    duplicateLocal: null,
    jobs: {},
    notice: null,
    batchResult: null,
    batchProgress: null,
    closeBatchResult: () => set({ batchResult: null }),
    pauseBatch: async () => {
        if (!batchTask || batchTask.paused) return;
        batchTask.paused = true;
        publishBatchProgress();
        // 正在下的任务逐个暂停；还没开始下的继续排队。
        await Promise.all([...batchTask.jobIds.keys()].map(id => get().pause(id)));
    },
    resumeBatch: async () => {
        if (!batchTask || !batchTask.paused) return;
        batchTask.paused = false;
        batchTask.resumeWaiters.splice(0).forEach(resume => resume());
        publishBatchProgress();
        await Promise.all([...batchTask.jobIds.keys()].map(id => get().resume(id)));
    },
    stopBatch: async () => {
        const task = batchTask;
        if (!task || task.stopped) return;
        task.stopped = true;
        // 停止也算结束了准备：准备循环被叫醒后不再取新歌。
        task.paused = false;
        task.resumeWaiters.splice(0).forEach(resume => resume());
        const ids = [...task.jobIds.keys()];
        publishBatchProgress();
        // 取消会逐条结算成「已取消」（settleBatchJob）；全取消完再交结果。
        await Promise.all(ids.map(id => get().cancel(id)));
        task.preparing = false;
        settleBatch();
    },
    openDialog: song => {
        overwriteTargets.clear();
        const token = ++dialogToken;
        const auto = useDownloadSettingsStore.getState().autoDownload;
        set({
            pendingSong: auto ? null : song,
            notice: null, availableQualities: null, qualitiesError: null,
            downloadedQualities: {}, confirmingQuality: null, duplicateLocal: null,
        });
        // 下载前先查本地库按档位分组：只有点同名档位才问覆盖，不同档位直接下。
        void (async () => {
            const downloaded = await findDownloadedQualities(song);
            if (token !== dialogToken) return;
            set({ downloadedQualities: downloaded });
            if (auto) {
                void startAutoDownloads(song, token);
                return;
            }
            probeQualities(song, token);
        })();
    },
    closeDialog: () => {
        overwriteTargets.clear();
        dialogToken += 1;
        set({ pendingSong: null, availableQualities: null, qualitiesError: null, downloadedQualities: {}, confirmingQuality: null, duplicateLocal: null });
    },
    confirmOverwrite: async () => {
        const song = get().pendingSong;
        const quality = get().confirmingQuality;
        if (!song || !quality) return;
        const duplicate = get().duplicateLocal;
        if (duplicate) overwriteTargets.set(downloadJobIdOf(song.id, quality), duplicate);
        // 保留 confirmingQuality，让紧接的 requestDownload 知道这次已确认，不再弹一次。
        await get().requestDownload(song, quality);
    },
    cancelDuplicate: () => set({ confirmingQuality: null, duplicateLocal: null }),
    requestDownload: async (song, quality, options) => {
        const id = downloadJobIdOf(song.id, quality);
        // 批量自己按档位查过重，不再借弹窗那套「问覆盖」的状态。
        const duplicate = options?.skipDuplicateCheck ? undefined : get().downloadedQualities[quality];
        if (duplicate && get().confirmingQuality !== quality) {
            set({ confirmingQuality: quality, duplicateLocal: duplicate });
            return;
        }
        const electron = electronOf();
        if (!electron?.startSongDownload) {
            set({ notice: '下载只在桌面版可用', pendingSong: null });
            return;
        }
        const settings = useDownloadSettingsStore.getState();
        if (!settings.downloadDirectory) {
            set({ notice: '请先在设置 → 存储里选好下载目录', pendingSong: null });
            return;
        }
        const token = (requestToken.get(id) ?? 0) + 1;
        requestToken.set(id, token);
        const isCurrent = () => requestToken.get(id) === token;
        // 点下音质就入队：取链/歌词是网络请求，可能要几秒，这期间队列里也要看得见。
        set(state => ({
            pendingSong: null,
            confirmingQuality: null,
            duplicateLocal: null,
            jobs: {
                ...state.jobs,
                [id]: { id, state: 'preparing', title: song.name, targetPath: '', received: 0, expected: 0, speed: 0, error: null },
            },
        }));
        try {
            // 只有下载字节走洛雪载体；同时按洛雪标的平台 id 问官方音源要同一首的详情。
            const [carrier, official] = await Promise.all([
                Promise.resolve(carriers.get(String(song.id)) ?? resolveDownloadCarrier(song)),
                officialSongOf(song),
            ]);
            if (!isCurrent()) return;
            if (!carrier) {
                set(state => ({ notice: '这首歌没有可用的洛雪下载载体', jobs: omitJob(state.jobs, id) }));
                return;
            }
            // 取歌词（官方源）和下载地址（洛雪载体）并行：都是网络请求，不互相等。
            const [ticket, lyrics] = await Promise.all([
                callLx<DownloadTicket>('download', carrier, quality),
                fetchLyricsForDownload(official),
            ]);
            if (!isCurrent()) return;
            // 文件名按用户看到的那首官方歌来；扩展名取载体实际拿到的音频格式。
            const extension = ticket.fileName.includes('.') ? ticket.fileName.slice(ticket.fileName.lastIndexOf('.') + 1) : 'mp3';
            const officialFileName = downloadFileNameOf(official, extension, quality);
            // 覆盖：写到本地已有文件的路径，让新字节替换旧文件；否则按设置算新路径。
            const overwrite = overwriteTargets.get(id);
            const targetPath = overwrite?.filePath && /^[A-Za-z]:/.test(overwrite.filePath)
                ? overwrite.filePath
                : targetPathOf(officialFileName, official);
            pending.set(id, {
                song: official,
                carrier,
                ticket: { ...ticket, fileName: officialFileName },
                lyrics,
                quality,
                replaceLocalSongId: overwrite?.id,
            });
            overwriteTargets.delete(id);
            set(state => ({
                jobs: {
                    ...state.jobs,
                    [id]: { ...state.jobs[id], state: 'queued', targetPath, title: official.name },
                },
            }));
            await electron.startSongDownload(id, ticket.url, targetPath);
        } catch (error) {
            pending.delete(id);
            if (!isCurrent()) return;
            // 批量里逐首的取链失败不用弹提示：这一批的结果弹窗会逐条说明，几十首一起弹只会刷屏。
            set(state => ({
                ...(batchTask ? {} : { notice: error instanceof Error ? error.message : String(error) }),
                jobs: omitJob(state.jobs, id),
            }));
        }
    },
    downloadSongs: async (songs, quality) => {
        const settings = useDownloadSettingsStore.getState();
        const ladder = qualityLadderFrom(quality);
        // 同一首歌被重复选中只下一份。
        const unique = [...new Map(songs.map(song => [String(song.id), song])).values()];
        const entries: BatchDownloadEntry[] = [];
        batchTask = {
            jobIds: new Map(),
            entries,
            requested: unique.length,
            downloaded: 0,
            prepared: 0,
            queued: 0,
            settled: 0,
            preparing: true,
            paused: false,
            stopped: false,
            resumeWaiters: [],
        };
        const task = batchTask;
        // 一首歌过完准备（入队或判定跳过）算一首：常驻面板的进度靠它。
        // 这一批已经被停止 / 换掉时不再记账：结果已经交出去了，迟到的条目只会改写它。
        const record = (song: SongResult, outcome: BatchDownloadOutcome) => {
            if (batchTask !== task) return;
            entries.push({ title: song.name, outcome });
            task.prepared += 1;
            publishBatchProgress();
        };
        set({ batchResult: null });
        // 本地歌、Navidrome、没有洛雪载体的音源下不了：先按同步的判定挑出来，免得逐首探测才知道。
        const targets = unique.filter(song => {
            if (canDownloadSong(song)) return true;
            record(song, 'no-source');
            return false;
        });
        publishBatchProgress();
        const electron = electronOf();
        if (!electron?.startSongDownload) {
            targets.forEach(song => record(song, 'unsupported'));
            task.preparing = false;
            settleBatch();
            return;
        }
        // 探测偶尔会碰到脚本换源、网络抖动：先重试几次再判这首取不到链。
        const attempts = 1 + settings.retryCount;
        const probe = async (carrier: SongResult): Promise<AudioQualityPreference[] | null> => {
            for (let attempt = 0; attempt < attempts; attempt += 1) {
                try {
                    const available = await callLx<AudioQualityPreference[]>('downloadQualities', carrier);
                    if (available.length > 0) return available;
                } catch (error) {
                    console.warn('[Download] batch quality probe failed; retrying', error);
                }
                if (attempt + 1 < attempts) await new Promise(done => setTimeout(done, 400 * (attempt + 1)));
            }
            return null;
        };
        const downloadOne = async (song: SongResult): Promise<void> => {
            try {
                // 本地乐库里已经有这首（任何档位）就不再下一份：批量是补歌，不是重下一次。
                // 想换档位重下，单首的下载弹窗里点那一档就行。
                const downloaded = await findDownloadedQualities(song);
                if (Object.keys(downloaded).length > 0) {
                    record(song, 'already-downloaded');
                    return;
                }
                const carrier = carriers.get(String(song.id)) ?? await resolveDownloadCarrier(song);
                if (!carrier) {
                    record(song, 'no-source');
                    return;
                }
                carriers.set(String(song.id), carrier);
                const available = await probe(carrier);
                if (!available) {
                    record(song, 'no-quality');
                    return;
                }
                for (const level of ladder) {
                    // 用户选的档位这首没有，就往下退一档（只降不升）。
                    if (!available.includes(level)) continue;
                    const id = downloadJobIdOf(song.id, level);
                    await get().requestDownload(song, level, { skipDuplicateCheck: true });
                    // 取链失败的会在里面把任务撤掉：任务还在才算这一首入队成功了。
                    const job = get().jobs[id];
                    if (!job) continue;
                    // 停止恰好落在取链这段时间里：这一批已经结束，刚入队的任务不该再跑。
                    if (batchTask !== task) {
                        void get().cancel(id);
                        return;
                    }
                    batchTask.jobIds.set(id, song.name);
                    task.prepared += 1;
                    task.queued += 1;
                    publishBatchProgress();
                    // 快得连进度都没等到就落地的，这里补记一次，别让它一直挂在待结算里。
                    if (job.state === 'done' || job.state === 'error' || job.state === 'canceled') {
                        settleBatchJob(id, job.state);
                    }
                    return;
                }
                record(song, 'no-quality');
            } catch (error) {
                console.warn('[Download] batch prepare failed; the song is skipped', error);
                record(song, 'no-quality');
            }
        };
        // 探测是网络请求，逐首串行会让队列看着只动一首：同时开工几条，字节下载的并发由主进程再收一次。
        let cursor = 0;
        const lanes = Math.min(Math.max(1, settings.maxConcurrent), targets.length);
        await Promise.all(Array.from({ length: lanes }, async () => {
            while (cursor < targets.length && !task.stopped) {
                await waitWhilePaused(task);
                if (task.stopped) return;
                await downloadOne(targets[cursor++]);
            }
        }));
        // 准备完了：入队的任务还在下就等进度把它们一个个结算掉，全下完了才把结果交出去。
        task.preparing = false;
        publishBatchProgress();
        settleBatch();
    },
    pause: async id => { await electronOf()?.pauseSongDownload(id); },
    resume: async id => { await electronOf()?.resumeSongDownload(id); },
    cancel: async id => {
        // 准备阶段主进程里还没有这个任务，用代次作废尚未返回的取链结果，避免取消后又冒出来。
        requestToken.set(id, (requestToken.get(id) ?? 0) + 1);
        await electronOf()?.cancelSongDownload(id);
        pending.delete(id);
        set(state => ({ jobs: omitJob(state.jobs, id) }));
        // 批量里被取消的那首也要在结果里说明，不能一直挂在待结算上。
        settleBatchJob(id, 'canceled');
    },
    clearFinished: () => set(state => ({
        jobs: Object.fromEntries(Object.entries(state.jobs).filter(([, job]) => (
            job.state !== 'done' && job.state !== 'error' && job.state !== 'canceled'
        ))),
    })),
    clearNotice: () => set({ notice: null }),
    subscribe: () => {
        const electron = electronOf();
        // 主进程下载器要的并发/重试：挂载时推一次，设置页改动时再推。
        pushDownloadConfig();
        const unsubscribeConfig = useDownloadSettingsStore.subscribe(pushDownloadConfig);
        // 页面重载后主进程里的任务还在：先把现有任务读回来，别让队列看起来是空的。
        void electron?.listSongDownloads?.().then(jobs => {
            if (!jobs.length) return;
            // 主进程的进度是权威值；HMR 重订阅时用旧 UI 状态盖回去会显示过期的进度。
            set(state => ({ jobs: { ...state.jobs, ...Object.fromEntries(jobs.map(job => [job.id, job])) } }));
        }).catch(() => {});
        const unsubscribeProgress = electron?.onSongDownloadProgress
            ? electron.onSongDownloadProgress(progress => {
                set(state => ({
                    jobs: {
                        ...state.jobs,
                        // 主进程推来的状态不带 title；保留准备阶段记下的歌名。
                        [progress.id]: {
                            ...state.jobs[progress.id],
                            ...progress,
                            title: Object.prototype.hasOwnProperty.call(state.jobs, progress.id)
                                ? state.jobs[progress.id].title
                                : undefined,
                        },
                    },
                }));
                // 批量下载：这一批入队的任务落地了（完成 / 失败 / 取消），结算掉它的结局。
                if (progress.state === 'done' || progress.state === 'error' || progress.state === 'canceled') {
                    settleBatchJob(progress.id, progress.state);
                }
                // 下载完成 → 完整入库（元数据+封面+歌词）。只做一次。
                if (progress.state === 'done') {
                    const meta = pending.get(progress.id);
                    pending.delete(progress.id);
                    if (meta && useDownloadSettingsStore.getState().addToLibrary) {
                        void registerDownloadedSong({
                            ticket: meta.ticket,
                            song: meta.song,
                            carrier: meta.carrier,
                            filePath: progress.targetPath,
                            fileSize: progress.received,
                            lyrics: meta.lyrics,
                            quality: meta.quality,
                            replaceLocalSongId: meta.replaceLocalSongId,
                        }).catch((error: unknown) => console.warn('[Download] library registration failed', error));
                    }
                }
            })
            : () => undefined;
        return () => {
            unsubscribeProgress();
            unsubscribeConfig();
        };
    },
}));
