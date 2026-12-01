import type { SongResult } from '../../types';
import { getPlaybackSourceRef } from '../../utils/appPlaybackGuards';
import { omni } from './omni';
import { lxPlatformOf, platformOfProvider } from './songPlatforms';

// src/services/onlineMusic/officialSongInfo.ts
// 下载时的信息源：洛雪只提供音频字节。歌名、歌手、专辑、封面、歌词都要按对应平台的官方音源取。
// 洛雪歌自带平台键（kg / tx / wy）和平台自己的 id，按这个 id 问官方音源的 getSongDetail —— 不按歌名猜。
// 官方音源没装、没配好、答不了时原样退回，下载本身不受影响（那条就是拿洛雪的信息入库）。
//
// 平台表是 songPlatforms.ts 那一份：和歌词路由、身份包装共用同一个映射，改一处三处都跟着变。

/** 官方平台音源之一（kugou / netease / qq），它的信息就是平台官方接口给的。 */
export const isOfficialProvider = (providerId: string): boolean => Boolean(platformOfProvider(providerId));

/** 官方详情缺专辑/封面/时长时，用洛雪那条自己的补上：宁可少一次请求，也不能把有信息的歌换成空信息。 */
const fillMissingFromCarrier = (detail: SongResult, carrier: SongResult): SongResult => {
    const albumName = detail.album.name || carrier.album.name;
    const albumId = detail.album.id || carrier.album.id;
    const coverUrl = detail.album.coverUrl || carrier.album.coverUrl;
    const durationMs = detail.durationMs || carrier.durationMs;
    if (
        albumName === detail.album.name
        && albumId === detail.album.id
        && coverUrl === detail.album.coverUrl
        && durationMs === detail.durationMs
    ) {
        return detail;
    }
    return {
        ...detail,
        durationMs,
        album: { ...detail.album, id: albumId, name: albumName, ...(coverUrl ? { coverUrl } : {}) },
    };
};

/**
 * 把洛雪歌换成对应平台官方音源里的同一首。已经是官方歌、没有平台键、或官方答不出来时原样返回。
 */
export const officialSongOf = async (song: SongResult): Promise<SongResult> => {
    const found = lxPlatformOf(song);
    if (!found) return song;
    const { platform, nativeId } = found;
    try {
        const detail = await omni.getSongDetail(platform.providerId, nativeId);
        if (!detail) return song;
        const detailRef = getPlaybackSourceRef(detail);
        // 官方源必须真的给了自己那首，否则不能用它的信息冒充。
        return detailRef.kind === 'online' && detailRef.providerId === platform.providerId
            ? fillMissingFromCarrier(detail, song)
            : song;
    } catch (error) {
        console.warn(`[Download] official details for ${platform.providerId}:${nativeId} failed`, error);
        return song;
    }
};
