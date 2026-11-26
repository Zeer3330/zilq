import type { SongResult } from '../types';

// src/utils/resolveSongLiked.ts
//
// 红心的显示口径全应用统一：**只看 Folia「我喜欢的音乐」**。点一下会同时写平台收藏和 Folia，
// 但平台那一边单独有收藏（比如以前点的）不算数——只有 Folia 这边有才算已收藏。
//
// Written down once because the player panel and the Electron remote bridge both need it and had
// grown identical copies inline - which is how the two surfaces would eventually disagree.

type SongLikedSources = {
    isFoliaSongLiked: (song: SongResult) => boolean;
    starredNavidromeSongIds: Set<string>;
};

export const resolveSongLiked = (
    song: SongResult | null,
    { isFoliaSongLiked }: SongLikedSources,
): boolean => Boolean(song && isFoliaSongLiked(song));
