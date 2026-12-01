import type { SongResult } from '../types';
import type { OnlineProviderId } from '../types/onlineMusic';
import { getAudioCarrier, getOnlineProviderIdForSong } from './appPlaybackGuards';

// src/utils/songDownloadAvailability.ts
// 下载入口的同步可用性判断：转接载体目前只接得住三家官方音源（加上载体自己的歌）。
// 这里不解析载体、不联网，只给按钮一个能不能点的答案；真正的换算在下载 store 里做。

export const SONG_DOWNLOAD_PROVIDER_IDS: readonly OnlineProviderId[] = ['kugou', 'netease', 'qq', 'lxmusic'];

/**
 * 有音频转接载体时看载体出自哪家，否则看歌自己的音源。
 * 本地歌、Navidrome、舞台歌和其它在线音源不显示下载入口。
 */
export const canDownloadSong = (song: SongResult | null | undefined): boolean => {
    if (!song) return false;
    const providerId = getOnlineProviderIdForSong(getAudioCarrier(song) ?? song);
    if (providerId === null) return false;
    return SONG_DOWNLOAD_PROVIDER_IDS.includes(providerId);
};
