import type { FoliumSourceAudioQuality, FoliumSourceSong } from '@folia/folium';
import { LX_QUALITIES } from './scripts.ts';
import type { LxPlatform, LxQuality } from './scripts.ts';

// sources/lxmusic/main/musicInfo.ts
// 交给洛雪脚本的东西怎么从宿主的歌和音质档换算出来：音质档的对应、脚本没有那一档时落到哪一档、musicInfo 的字段。

// 宿主的音质档 → 洛雪的音质档。
export const QUALITY_TO_LX: Record<FoliumSourceAudioQuality, LxQuality> = {
    standard: '128k', high: '320k', ultra: '320k', lossless: 'flac', hires: 'flac24bit',
};
export const LX_TO_QUALITY: Record<LxQuality, FoliumSourceAudioQuality> = {
    '128k': 'standard', '320k': 'high', flac: 'lossless', flac24bit: 'hires',
};

/** 脚本支持的档里离要的那档最近的：先往低找，再往高找。 */
export const pickLxQuality = (wanted: LxQuality, supported: readonly LxQuality[]): LxQuality | null => {
    const at = LX_QUALITIES.indexOf(wanted);
    for (let index = at; index >= 0; index -= 1) if (supported.includes(LX_QUALITIES[index])) return LX_QUALITIES[index];
    for (let index = at + 1; index < LX_QUALITIES.length; index += 1) if (supported.includes(LX_QUALITIES[index])) return LX_QUALITIES[index];
    return null;
};

/** 档位从高到低的序号（索引越大越高）。 */
export const LX_QUALITY_RANK: Record<LxQuality, number> = Object.fromEntries(LX_QUALITIES.map((quality, index) => [quality, index])) as Record<LxQuality, number>;

/** 一组档位里最高的那档；空集回 null。 */
export const highestLxQuality = (qualities: readonly LxQuality[]): LxQuality | null => {
    let best: LxQuality | null = null;
    for (const quality of qualities) if (best === null || LX_QUALITY_RANK[quality] > LX_QUALITY_RANK[best]) best = quality;
    return best;
};

/**
 * 从「实际探测可用」的档里挑一档给脚本取流，优先高音质：
 *   1. 要的那档可用就用它（尊重用户显式选档）；
 *   2. 否则先升档——更高的里面挑最高的；
 *   3. 都没有再降档——更低的里面挑最高的（尽量不牺牲太多）。
 * `available` 为空时退回脚本声明的档位集合。
 */
export const pickBestLxQuality = (wanted: LxQuality, available: readonly LxQuality[]): LxQuality | null => {
    const usable = available.length ? available : [];
    if (usable.includes(wanted)) return wanted;
    const rank = LX_QUALITY_RANK[wanted];
    const higher = usable.filter(quality => LX_QUALITY_RANK[quality] > rank);
    if (higher.length) return highestLxQuality(higher);
    return highestLxQuality(usable.filter(quality => LX_QUALITY_RANK[quality] < rank));
};

/**
 * 严格按用户选的档取流：所选档可用就用它，不可用只往低档退（挑最接近的），绝不偷偷升档。
 * 「预设了标准档却实际播了无损」违反用户预期，也让音质页显示的档和选中的对不上，所以取流只认这一条。
 * 可用档为空时回 null（调用方再退回脚本声明的档）。
 */
export const pickStrictLxQuality = (wanted: LxQuality, available: readonly LxQuality[]): LxQuality | null => {
    if (available.includes(wanted)) return wanted;
    return highestLxQuality(available.filter(quality => LX_QUALITY_RANK[quality] < LX_QUALITY_RANK[wanted]));
};

const interval = (durationMs: number): string => {
    const seconds = Math.max(0, Math.round(durationMs / 1000));
    return `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;
};

/**
 * 交给脚本的 musicInfo：洛雪自己的字段（name、singer、source、songmid、interval、albumName、img、hash、
 * strMediaMid…），外加各家脚本常读的别名（PR #1177 实测真实脚本后补的那一串）。
 */
export const buildMusicInfo = (platform: LxPlatform, nativeId: string, song: FoliumSourceSong): Record<string, unknown> => {
    const text = (value: unknown) => (typeof value === 'string' ? value.slice(0, 512) : '');
    const singer = (Array.isArray(song.artists) ? song.artists : []).map(artist => text(artist?.name)).filter(Boolean).join('、');
    const durationMs = Number.isFinite(song.durationMs) ? Number(song.durationMs) : 0;
    const data = song.data && typeof song.data === 'object' ? song.data : {};
    const albumName = text(song.album?.name);
    return {
        name: text(song.title),
        title: text(song.title),
        singer,
        artist: singer,
        source: platform,
        platform,
        songmid: nativeId,
        songId: platform === 'tx' && text(data.songId) ? text(data.songId) : nativeId,
        songid: nativeId,
        musicId: nativeId,
        musicid: nativeId,
        id: nativeId,
        mid: nativeId,
        rid: nativeId,
        copyrightId: nativeId,
        interval: interval(durationMs),
        duration: Math.round(durationMs / 1000),
        albumName,
        album: albumName,
        albumId: text(data.albumId),
        img: text(song.coverUrl ?? song.album?.coverUrl),
        ...(platform === 'kg' ? { hash: nativeId, ...(text(data.audioId) ? { audioId: text(data.audioId) } : {}) } : {}),
        ...(platform === 'tx' ? { strMediaMid: text(data.mediaMid), albumMid: text(data.albumMid) } : {}),
    };
};
