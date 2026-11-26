import { omni } from '../onlineMusic/omni';
import { getNavidromeConfig, navidromeApi } from '../navidromeService';
import { setFoliaSongFavorite, toggleFoliaSongFavorite } from '../foliaPlaylist/foliaPlaylistService';
import { useFoliaPlaylistsStore } from '../../stores/useFoliaPlaylistsStore';
import { useLibraryStore } from '../../stores/useLibraryStore';
import { getPlaybackSongKey, getPlaybackSourceRef, isNavidromePlaybackSong, resolveNavidromePlaybackCarrier } from '../../utils/appPlaybackGuards';
import { likesGoToFolia } from '../../utils/foliaHeart';
import { createLikePresses, type LikePress } from '../../utils/likePresses';
import type { SongResult } from '../../types';

// src/services/songLike/unifiedSongLike.ts
// 全应用的一颗红心：**显示只看 Folia「我喜欢的音乐」**——不在里面就是未收藏；点一下，
// 平台账号（有收藏能力时）和 Folia 一起加进去（或一起移除）。没有账号收藏能力的音源和本地歌
// 只进 Folia；Navidrome 的星标也跟 Folia 同步。
// 按钮只负责显示 isUnifiedSongLiked 和调用 pressUnifiedSongLike，不再各写一份口径。

const navidromePresses = createLikePresses({ name: 'navidrome' });
// Folia 这一半也要按歌串行：连按时最后一次想要的状态才是最终写进「我喜欢的音乐」的状态。
const foliaPresses = createLikePresses({ name: 'folia' });

const foliaLiked = (song: SongResult): boolean => (
    useFoliaPlaylistsStore.getState().favoriteKeys.has(getPlaybackSongKey(song))
);

/** 这颗红心该不该点亮：只看 Folia「我喜欢的音乐」里有没有这首歌。 */
export const isUnifiedSongLiked = (song: SongResult | null | undefined): boolean => (
    Boolean(song && foliaLiked(song))
);

/** Folia 那一半的写入不挡住平台的即时回执：失败只记日志，平台结果仍是这次点击的结果。 */
const syncFolia = (song: SongResult, wanted: boolean): void => {
    const press = foliaPresses.press(getPlaybackSongKey(song), wanted, async (liked, signal) => {
        if (signal.aborted) return;
        await setFoliaSongFavorite(song, liked);
    });
    void press.settled.then(outcome => {
        if (!outcome.ok) console.warn('[Like] Failed to sync the Folia favorite playlist', outcome.error);
    });
};

const foliaOnlyPress = (song: SongResult, wanted: boolean): LikePress => ({
    wanted,
    joined: false,
    settled: (async () => {
        try {
            const liked = await toggleFoliaSongFavorite(song);
            return { ok: true, liked };
        } catch (error) {
            return { ok: false, error };
        }
    })(),
});

/** 红心按一下：返回想要的新状态、是不是并进了正在进行的请求，以及请求的结果。 */
export const pressUnifiedSongLike = (song: SongResult): LikePress => {
    const wanted = !isUnifiedSongLiked(song);

    if (isNavidromePlaybackSong(song)) {
        const carrier = resolveNavidromePlaybackCarrier(song);
        if (!carrier) return foliaOnlyPress(song, wanted);
        const songId = carrier.navidromeData.id;
        const press = navidromePresses.press(songId, wanted, async starred => {
            const config = getNavidromeConfig();
            if (!config) throw new Error('Navidrome is not configured');
            const changed = starred
                ? await navidromeApi.star(config, songId)
                : await navidromeApi.unstar(config, songId);
            if (!changed) throw new Error('Navidrome did not take the star');
            useLibraryStore.getState().setStarredNavidromeSongIds(previous => {
                const next = new Set(previous);
                if (starred) next.add(songId);
                else next.delete(songId);
                return next;
            });
        });
        syncFolia(song, wanted);
        return press;
    }

    const source = getPlaybackSourceRef(song);
    if (source.kind === 'online' && !likesGoToFolia(song) && omni.canLikeSong(song)) {
        const press = omni.pressSongLike(song, wanted);
        syncFolia(song, wanted);
        return press;
    }

    return foliaOnlyPress(song, wanted);
};
