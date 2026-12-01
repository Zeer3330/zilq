import type { SongResult } from '../types';
import { getPlaybackSongKey } from '../utils/appPlaybackGuards';
import { readStoredString, setStoredString } from '../stores/storagePrimitives';

// src/karaoke/karaokeRecent.ts
// K 歌「最近唱过」：在这台机器上唱过的歌，最近 10 首，新的在前。只按歌曲身份去重（同一首歌唱十次只占一行，
// 且会被顶到最前），和「最近播放」是两份记录：播放记录由播放器写，这里只由进 K 歌的那一刻写。

/** 存储键：K 歌最近唱过（D507 登记在 dev/dedicatus/storageKeys.mjs）。 */
export const KARAOKE_RECENT_KEY = 'folia_karaoke_recent';
/** 留几首。 */
export const KARAOKE_RECENT_LIMIT = 10;

/** 一条记录：唱过的歌与最后一次唱的时间（毫秒）。 */
export type KaraokeRecentEntry = { song: SongResult; at: number };

/** 一首歌的身份：播放器那套跨来源唯一键（平台 + mediaId；本地歌用 library 里的 songId）。 */
const identityOf = (song: SongResult): string => getPlaybackSongKey(song);

const isEntry = (value: unknown): value is KaraokeRecentEntry => (
    typeof value === 'object' && value !== null
    && typeof (value as KaraokeRecentEntry).at === 'number'
    && Number.isFinite((value as KaraokeRecentEntry).at)
    && typeof (value as KaraokeRecentEntry).song === 'object'
    && (value as KaraokeRecentEntry).song !== null
);

/** 读回：坏数据、过期形状一律丢掉，最多 10 条、新的在前。 */
export const readKaraokeRecent = (): KaraokeRecentEntry[] => {
    const raw = readStoredString(KARAOKE_RECENT_KEY);
    if (!raw) return [];
    try {
        const parsed: unknown = JSON.parse(raw);
        if (!Array.isArray(parsed)) return [];
        const seen = new Set<string>();
        const out: KaraokeRecentEntry[] = [];
        for (const value of parsed) {
            if (!isEntry(value)) continue;
            const key = identityOf(value.song);
            if (seen.has(key)) continue;
            seen.add(key);
            out.push({ song: value.song, at: value.at });
            if (out.length >= KARAOKE_RECENT_LIMIT) break;
        }
        return out;
    } catch {
        return [];
    }
};

/**
 * 记一首唱过的歌：顶到最前、同歌去重、裁到 10 条。
 * 返回新列表（调用方可以直接渲染，不必再读一次存储）。
 */
export const rememberKaraokeSong = (song: SongResult, at = Date.now()): KaraokeRecentEntry[] => {
    const key = identityOf(song);
    const kept = readKaraokeRecent().filter(entry => identityOf(entry.song) !== key);
    const next = [{ song, at }, ...kept].slice(0, KARAOKE_RECENT_LIMIT);
    try {
        setStoredString(KARAOKE_RECENT_KEY, JSON.stringify(next));
    } catch {
        // 存不下来（隐私模式、配额满）时只影响下次启动，不打断这一场。
    }
    return next;
};
