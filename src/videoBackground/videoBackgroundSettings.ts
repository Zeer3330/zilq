import { getStoredBoolean, getStoredNumber, getStoredString, setStoredBoolean, setStoredNumber, setStoredString } from '../stores/storagePrimitives';

// src/videoBackground/videoBackgroundSettings.ts
// 「视频背景」的设置项：键名、类型、默认值、取值范围。键都带 folia_video_background_ 前缀，登记在 D507。
// 这些值的归属是宿主自己（不再是模组参数），改值只经 videoBackgroundStore 的 setter。

export const KEY_ENABLED = 'folia_video_background_enabled';
export const KEY_MODE = 'folia_video_background_mode';
export const KEY_SIZE = 'folia_video_background_size';
export const KEY_OPACITY = 'folia_video_background_opacity';
export const KEY_FOLLOW = 'folia_video_background_follow';
export const KEY_BLUR = 'folia_video_background_blur';
export const KEY_OFFSET = 'folia_video_background_offset';
export const KEY_QUALITY = 'folia_video_background_quality';
export const KEY_IGNORE_CASE = 'folia_video_background_ignore_case';
export const KEY_FIT = 'folia_video_background_fit';
export const KEY_CACHE_MODE = 'folia_video_background_cache_mode';
export const KEY_PREFER_LOCAL = 'folia_video_background_prefer_local';
export const KEY_CACHE_LIMIT = 'folia_video_background_cache_limit_mb';
export const KEY_CACHE_DIR_MODE = 'folia_video_background_cache_dir_mode';
export const KEY_CACHE_DIR_PATH = 'folia_video_background_cache_dir_path';
/** 旧版模组与 K 歌抽屉用的键，只在首次启动时读一次做迁移。 */
export const LEGACY_ENABLED_KEY = 'mv_background_enabled';

export type VideoBackgroundMode = 'background' | 'window' | 'both';
export type VideoBackgroundSize = 'small' | 'medium' | 'large';
export type VideoBackgroundFit = 'cover' | 'contain';
export type VideoBackgroundQuality = '4k' | '1080p60' | '1080p' | '720p' | '480p';
export type VideoCacheMode = 'off' | 'picked' | 'best';
export type VideoCacheDirMode = 'auto' | 'videos' | 'downloads' | 'music' | 'custom';

export const OPACITY_BOUNDS = { min: 0.2, max: 1 } as const;
export const BLUR_BOUNDS = { min: 0, max: 40 } as const;
export const OFFSET_BOUNDS = { min: -5000, max: 5000 } as const;
export const CACHE_LIMIT_BOUNDS = { min: 100, max: 20000 } as const;

const MODES: VideoBackgroundMode[] = ['background', 'window', 'both'];
const SIZES: VideoBackgroundSize[] = ['small', 'medium', 'large'];
const FITS: VideoBackgroundFit[] = ['cover', 'contain'];
const QUALITIES: VideoBackgroundQuality[] = ['4k', '1080p60', '1080p', '720p', '480p'];
const CACHE_MODES: VideoCacheMode[] = ['off', 'picked', 'best'];
const CACHE_DIR_MODES: VideoCacheDirMode[] = ['auto', 'videos', 'downloads', 'music', 'custom'];

export const DEFAULT_QUALITY: VideoBackgroundQuality = '1080p';

const clamp = (value: number, min: number, max: number, fallback: number) => (
    Number.isFinite(value) ? Math.max(min, Math.min(max, Math.round(value))) : fallback
);

const clampFloat = (value: number, min: number, max: number, fallback: number) => (
    Number.isFinite(value) ? Math.max(min, Math.min(max, value)) : fallback
);

const pickOne = <T extends string>(raw: string, allowed: readonly T[], fallback: T): T => (
    allowed.includes(raw as T) ? (raw as T) : fallback
);

export interface VideoBackgroundSettings {
    enabled: boolean;
    mode: VideoBackgroundMode;
    size: VideoBackgroundSize;
    opacity: number;
    followPlayback: boolean;
    blurPx: number;
    offsetMs: number;
    quality: VideoBackgroundQuality;
    ignoreCase: boolean;
    fit: VideoBackgroundFit;
    cacheMode: VideoCacheMode;
    preferLocal: boolean;
    cacheLimitMb: number;
    cacheDirMode: VideoCacheDirMode;
    cacheDirPath: string;
}

/** 读盘。旧键只在没有新键时用一次，迁移完新键就存在了。 */
export const loadSettings = (): VideoBackgroundSettings => {
    const legacy = typeof window === 'undefined' ? null : localStorage.getItem(LEGACY_ENABLED_KEY);
    return {
        // 默认开着：装了这项功能就是想要它；但没解析到视频时不显示任何东西。
        enabled: getStoredBoolean(KEY_ENABLED, legacy !== null ? legacy === 'true' : true),
        mode: pickOne(getStoredString(KEY_MODE, 'background'), MODES, 'background'),
        size: pickOne(getStoredString(KEY_SIZE, 'medium'), SIZES, 'medium'),
        opacity: clampFloat(getStoredNumber(KEY_OPACITY, 1), OPACITY_BOUNDS.min, OPACITY_BOUNDS.max, 1),
        followPlayback: getStoredBoolean(KEY_FOLLOW, true),
        blurPx: clamp(getStoredNumber(KEY_BLUR, 0), BLUR_BOUNDS.min, BLUR_BOUNDS.max, 0),
        offsetMs: clamp(getStoredNumber(KEY_OFFSET, 0), OFFSET_BOUNDS.min, OFFSET_BOUNDS.max, 0),
        quality: pickOne(getStoredString(KEY_QUALITY, DEFAULT_QUALITY), QUALITIES, DEFAULT_QUALITY),
        ignoreCase: getStoredBoolean(KEY_IGNORE_CASE, true),
        fit: pickOne(getStoredString(KEY_FIT, 'cover'), FITS, 'cover'),
        cacheMode: pickOne(getStoredString(KEY_CACHE_MODE, 'off'), CACHE_MODES, 'off'),
        preferLocal: getStoredBoolean(KEY_PREFER_LOCAL, true),
        cacheLimitMb: clamp(getStoredNumber(KEY_CACHE_LIMIT, 2048), CACHE_LIMIT_BOUNDS.min, CACHE_LIMIT_BOUNDS.max, 2048),
        cacheDirMode: pickOne(getStoredString(KEY_CACHE_DIR_MODE, 'auto'), CACHE_DIR_MODES, 'auto'),
        cacheDirPath: getStoredString(KEY_CACHE_DIR_PATH, ''),
    };
};

/** 一项一项写回去。调用方只传改过的那几个键，这里是「值 → 键」的唯一映射。 */
export const persistSetting = <K extends keyof VideoBackgroundSettings>(key: K, value: VideoBackgroundSettings[K]) => {
    switch (key) {
        case 'enabled': setStoredBoolean(KEY_ENABLED, Boolean(value)); break;
        case 'mode': setStoredString(KEY_MODE, String(value)); break;
        case 'size': setStoredString(KEY_SIZE, String(value)); break;
        case 'opacity': setStoredNumber(KEY_OPACITY, Number(value)); break;
        case 'followPlayback': setStoredBoolean(KEY_FOLLOW, Boolean(value)); break;
        case 'blurPx': setStoredNumber(KEY_BLUR, Number(value)); break;
        case 'offsetMs': setStoredNumber(KEY_OFFSET, Number(value)); break;
        case 'quality': setStoredString(KEY_QUALITY, String(value)); break;
        case 'ignoreCase': setStoredBoolean(KEY_IGNORE_CASE, Boolean(value)); break;
        case 'fit': setStoredString(KEY_FIT, String(value)); break;
        case 'cacheMode': setStoredString(KEY_CACHE_MODE, String(value)); break;
        case 'preferLocal': setStoredBoolean(KEY_PREFER_LOCAL, Boolean(value)); break;
        case 'cacheLimitMb': setStoredNumber(KEY_CACHE_LIMIT, Number(value)); break;
        case 'cacheDirMode': setStoredString(KEY_CACHE_DIR_MODE, String(value)); break;
        case 'cacheDirPath': setStoredString(KEY_CACHE_DIR_PATH, String(value)); break;
        default: break;
    }
};

/** 主进程那三个接口要的缓存位置参数（目录位置，不是「存不存」的策略）。 */
export const cacheSpecOf = (settings: VideoBackgroundSettings) => ({
    mode: settings.cacheDirMode,
    path: settings.cacheDirPath,
});

export const clampOpacity = (value: number) => clampFloat(value, OPACITY_BOUNDS.min, OPACITY_BOUNDS.max, 1);
export const clampBlur = (value: number) => clamp(value, BLUR_BOUNDS.min, BLUR_BOUNDS.max, 0);
export const clampOffset = (value: number) => clamp(value, OFFSET_BOUNDS.min, OFFSET_BOUNDS.max, 0);
export const clampCacheLimit = (value: number) => clamp(value, CACHE_LIMIT_BOUNDS.min, CACHE_LIMIT_BOUNDS.max, 2048);
