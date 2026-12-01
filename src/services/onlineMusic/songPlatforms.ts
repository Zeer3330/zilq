import type { SongResult } from '../../types';
import type { OnlineProviderId } from '../../types/onlineMusic';
import { getOnlineProviderIdForSong, getPlaybackSourceRef } from '../../utils/appPlaybackGuards';
import { platformOfKey, splitLxSongId, type SongPlatformRow } from '../../utils/songPlatformTable';

// src/services/onlineMusic/songPlatforms.ts
// 平台表本身在 utils/songPlatformTable.ts（纯数据，播放守卫也要读它）；这里只加「按一首歌」的那层：
// 从歌里认出平台与 nativeId，以及「官方身份视角」的那份歌。
//
// 歌词路由（lxOfficialLyrics）、下载信息（officialSongInfo）、身份包装（planPlayback）都读这里。
// 音源侧那份反向表（sources/lxmusic/client/lxCounterparts.ts）由单测断言与本表一致。

export { SONG_PLATFORMS, platformOfKey, platformOfProvider, lxSongIdOf } from '../../utils/songPlatformTable';
export type SongPlatform = SongPlatformRow;

export interface OfficialSong {
    /** 官方平台视角的 song，id 与精确 id 字段都已换成平台自己的。 */
    song: SongResult;
    providerId: OnlineProviderId;
}

/**
 * 洛雪歌的平台与平台自己的 id。`platformKey` 优先（音源自己声明的），没有再读 id 前缀；
 * 不是洛雪歌、平台没有内置音源、或 nativeId 形状不对时 null。
 */
export const lxPlatformOf = (song: SongResult | null | undefined): { platform: SongPlatform; nativeId: string } | null => {
    if (!song || getOnlineProviderIdForSong(song) !== 'lxmusic') return null;
    const ref = getPlaybackSourceRef(song);
    if (ref.kind !== 'online') return null;
    const declared = typeof ref.providerData?.platformKey === 'string' ? ref.providerData.platformKey : '';
    const byId = splitLxSongId(ref.mediaId || song.id);
    // 声明了平台键就以它为准（id 前缀可能被上游改过）；此时 nativeId 取「去掉前缀的那段」。
    if (declared) {
        const platform = platformOfKey(declared);
        const nativeId = byId?.nativeId ?? String(ref.mediaId || song.id);
        if (!platform || !nativeId || !platform.nativeId.test(nativeId)) return null;
        return { platform, nativeId };
    }
    if (!byId) return null;
    return { platform: byId.row, nativeId: byId.nativeId };
};

/**
 * 把一首洛雪歌解析成「实际平台」的官方视角（纯换 id / 身份，零请求）。
 * 不是洛雪歌、平台没对应内置音源、或 nativeId 形状不对时返回 null。
 *
 * 只改身份字段，保留歌名/歌手/专辑/时长/封面等展示数据。
 */
export const officialIdentityOf = (song: SongResult): OfficialSong | null => {
    const found = lxPlatformOf(song);
    if (!found) return null;
    const { platform, nativeId } = found;
    const official: SongResult = {
        ...song,
        id: nativeId,
        sourceRef: { kind: 'online', providerId: platform.providerId, mediaId: nativeId },
        // 精确 id 字段：酷狗歌词读 lyricIds.kugou，QQ 读 data.songMid/lyricIds.qq，副歌也用它们。
        ...(platform.idField === 'kgHash' ? { kgHash: nativeId.toLowerCase() } : {}),
        ...(platform.idField === 'qqMid' ? { qqMid: nativeId } : {}),
    };
    // 身份换了，音频还是原来那首（要不要挂载体由调用方决定）；这里不动 playbackVia。
    return { song: official, providerId: platform.providerId };
};
