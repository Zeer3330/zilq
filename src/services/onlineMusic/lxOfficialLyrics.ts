import type { SongResult } from '../../types';
import type { OnlineProviderId } from '../../types/onlineMusic';
import { officialIdentityOf, platformOfKey, type OfficialSong } from './songPlatforms';

// src/services/onlineMusic/lxOfficialLyrics.ts
// 洛雪歌按「实际平台」取歌词的路由。
//
// 洛雪的歌 id 里带着平台自己的精确 id，这首歌在歌词上完全等价于该平台的官方歌：构造一个「官方平台视角」
// 的 song 交给对应 provider 的歌词能力，就能拿到同一首歌、精确 id 的歌词，不必问脚本、也不必按歌名搜索匹配。
// 官方源没启用/取不到时返回 null，调用方回退到洛雪脚本。
//
// 平台表只剩 songPlatforms.ts 那一份；这个文件只表达「歌词需要这个视角」。

export type OfficialLyricsSong = OfficialSong;

/** 平台键 → 内置音源 id；表里没有（酷我 kw）时 null。 */
export const providerOfLxPlatform = (platformKey: string | null | undefined): OnlineProviderId | null => (
    platformOfKey(platformKey)?.providerId ?? null
);

/**
 * 把一首洛雪歌解析成「实际平台」的官方歌词视角；不是洛雪歌、平台没对应内置音源、
 * 或 nativeId 形状不对时返回 null（调用方照旧走洛雪脚本）。
 */
export const officialLyricsSongOf = (song: SongResult): OfficialLyricsSong | null => officialIdentityOf(song);
