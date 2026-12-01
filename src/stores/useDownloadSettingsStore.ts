import { create } from 'zustand';
import type { AudioQualityPreference } from '../types/onlineMusic';
import { getStoredString, setStoredString } from './storagePrimitives';

// src/stores/useDownloadSettingsStore.ts
// 下载设置：路径、默认音质、归档方式、同时下载数、失败重试次数。下载目录是本地乐库目录（在设置里配好），下载不再逐首弹窗。
// 并发与重试由主进程下载器执行，设置变化时经 configureSongDownloads 推过去。

const KEY_DIRECTORY = 'song_download_directory';
const KEY_QUALITY = 'song_download_quality';
const KEY_ARTIST_SUBDIR = 'song_download_artist_subdir';
const KEY_ADD_TO_LIBRARY = 'song_download_add_to_library';
const KEY_MAX_CONCURRENT = 'song_download_max_concurrent';
const KEY_RETRY_COUNT = 'song_download_retry_count';
const KEY_AUTO_DOWNLOAD = 'song_download_auto_download';
const KEY_AUTO_QUALITIES = 'song_download_auto_qualities';

export const MAX_DOWNLOAD_CONCURRENT = 6;
export const MAX_DOWNLOAD_RETRIES = 3;

const readBool = (key: string, fallback: boolean): boolean => {
    const raw = getStoredString(key, '');
    return raw === '' ? fallback : raw === '1';
};

const readInt = (key: string, fallback: number, min: number, max: number): number => {
    const raw = getStoredString(key, '');
    if (raw === '') return fallback;
    const number = Number(raw);
    return Number.isFinite(number) ? Math.min(max, Math.max(min, Math.round(number))) : fallback;
};

const QUALITIES: readonly string[] = ['standard', 'high', 'lossless', 'hires'];
const isQuality = (value: string): value is AudioQualityPreference => QUALITIES.includes(value);
const readQuality = (): AudioQualityPreference => {
    const raw = getStoredString(KEY_QUALITY, 'lossless');
    return isQuality(raw) ? raw : 'lossless';
};

/** 自动下载的档位：逗号分隔存字符串；一个都没勾过时至少留默认档，免得开关打开了却不下载。 */
const DEFAULT_AUTO_QUALITIES: readonly AudioQualityPreference[] = ['standard', 'high', 'lossless'];
const readAutoQualities = (): AudioQualityPreference[] => {
    const raw = getStoredString(KEY_AUTO_QUALITIES, '');
    if (!raw) return [...DEFAULT_AUTO_QUALITIES];
    const values = raw.split(',').filter(isQuality);
    return values.length ? [...new Set(values)] : [...DEFAULT_AUTO_QUALITIES];
};

/** 把当前的并发/重试推给主进程下载器（没有桌面桥时什么都不做）。 */
export const pushDownloadConfig = (): void => {
    const { maxConcurrent, retryCount } = useDownloadSettingsStore.getState();
    // 网页版没有这个桥（window.electron 的类型假定桌面版有它），按运行时实际有没有来调。
    const bridge = (window as unknown as {
        electron?: { configureSongDownloads?: (config: { maxConcurrent: number; retryCount: number }) => Promise<unknown> };
    }).electron;
    const configure = bridge?.configureSongDownloads;
    if (configure) void configure({ maxConcurrent, retryCount }).catch(() => {});
};

export interface DownloadSettings {
    downloadDirectory: string;
    defaultQuality: AudioQualityPreference;
    artistSubdir: boolean;
    addToLibrary: boolean;
    /** 同时下载几首（1–6）。 */
    maxConcurrent: number;
    /** 一首失败后自动重下几次（0–3）。 */
    retryCount: number;
    /** 打开后点下载不再选档位，直接按 autoQualities 探测并下载。 */
    autoDownload: boolean;
    /** 自动下载时要一起下载的档位（可多选）。 */
    autoQualities: AudioQualityPreference[];
}

interface DownloadSettingsStore extends DownloadSettings {
    setDirectory: (dir: string) => void;
    setQuality: (q: AudioQualityPreference) => void;
    setArtistSubdir: (on: boolean) => void;
    setAddToLibrary: (on: boolean) => void;
    setMaxConcurrent: (n: number) => void;
    setRetryCount: (n: number) => void;
    setAutoDownload: (on: boolean) => void;
    toggleAutoQuality: (q: AudioQualityPreference) => void;
}

export const useDownloadSettingsStore = create<DownloadSettingsStore>((set) => ({
    downloadDirectory: getStoredString(KEY_DIRECTORY, ''),
    defaultQuality: readQuality(),
    artistSubdir: readBool(KEY_ARTIST_SUBDIR, true),
    addToLibrary: readBool(KEY_ADD_TO_LIBRARY, true),
    maxConcurrent: readInt(KEY_MAX_CONCURRENT, 3, 1, MAX_DOWNLOAD_CONCURRENT),
    retryCount: readInt(KEY_RETRY_COUNT, 1, 0, MAX_DOWNLOAD_RETRIES),
    autoDownload: readBool(KEY_AUTO_DOWNLOAD, false),
    autoQualities: readAutoQualities(),
    setDirectory: dir => { setStoredString(KEY_DIRECTORY, dir); set({ downloadDirectory: dir }); },
    setQuality: q => { setStoredString(KEY_QUALITY, q); set({ defaultQuality: q }); },
    setArtistSubdir: on => { setStoredString(KEY_ARTIST_SUBDIR, on ? '1' : '0'); set({ artistSubdir: on }); },
    setAddToLibrary: on => { setStoredString(KEY_ADD_TO_LIBRARY, on ? '1' : '0'); set({ addToLibrary: on }); },
    setMaxConcurrent: n => {
        const value = Math.min(MAX_DOWNLOAD_CONCURRENT, Math.max(1, Math.round(n)));
        setStoredString(KEY_MAX_CONCURRENT, String(value));
        set({ maxConcurrent: value });
        pushDownloadConfig();
    },
    setRetryCount: n => {
        const value = Math.min(MAX_DOWNLOAD_RETRIES, Math.max(0, Math.round(n)));
        setStoredString(KEY_RETRY_COUNT, String(value));
        set({ retryCount: value });
        pushDownloadConfig();
    },
    setAutoDownload: on => {
        setStoredString(KEY_AUTO_DOWNLOAD, on ? '1' : '0');
        set({ autoDownload: on });
    },
    toggleAutoQuality: q => {
        if (!isQuality(q)) return;
        const current = useDownloadSettingsStore.getState().autoQualities;
        let next = current.includes(q) ? current.filter(item => item !== q) : [...current, q];
        // 全不勾会让开关空转：退回默认档，想彻底不自动下载就关掉开关。
        if (next.length === 0) next = [...DEFAULT_AUTO_QUALITIES];
        // 保持和档位表一致的显示顺序。
        const ordered = QUALITIES.filter(item => next.includes(item as AudioQualityPreference)) as AudioQualityPreference[];
        setStoredString(KEY_AUTO_QUALITIES, ordered.join(','));
        set({ autoQualities: ordered });
    },
}));
