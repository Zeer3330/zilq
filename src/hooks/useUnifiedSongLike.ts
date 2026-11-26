import { useFoliaPlaylistsStore } from '../stores/useFoliaPlaylistsStore';
import { useLibraryStore } from '../stores/useLibraryStore';
import { useOnlineProviderAccountStore } from '../stores/useOnlineProviderAccountStore';
import { isUnifiedSongLiked } from '../services/songLike/unifiedSongLike';
import type { SongResult } from '../types';

// src/hooks/useUnifiedSongLike.ts
// 任意一首歌的红心状态（不限当前播放曲）：只看 Folia「我喜欢的音乐」。服务用 getState 读后端，
// 这里订上对应 store，Folia 收藏一变，所有按钮立刻跟着变。

export const useUnifiedSongLike = (song: SongResult | null | undefined): boolean => {
    useFoliaPlaylistsStore(state => state.favoriteKeys);
    useOnlineProviderAccountStore(state => state.accounts);
    useLibraryStore(state => state.starredNavidromeSongIds);
    return isUnifiedSongLiked(song);
};

export default useUnifiedSongLike;
