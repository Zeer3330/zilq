import { omni } from '../onlineMusic/omni';
import { getNavidromeConfig, navidromeApi } from '../navidromeService';
import { setFoliaSongFavorite, unsetFoliaSongFavorites } from '../foliaPlaylist/foliaPlaylistService';
import { useFoliaPlaylistsStore } from '../../stores/useFoliaPlaylistsStore';
import { useLibraryStore } from '../../stores/useLibraryStore';
import { getLikeIdentitySong, getPlaybackSourceRef, getUnifiedLikeKey, getUnifiedLikeKeys, isNavidromePlaybackSong, resolveNavidromePlaybackCarrier } from '../../utils/appPlaybackGuards';
import { likesGoToFolia } from '../../utils/foliaHeart';
import { createLikePresses, type LikePress } from '../../utils/likePresses';
import type { SongResult } from '../../types';

// src/services/songLike/unifiedSongLike.ts
// 全应用的一颗红心：**显示只看 Folia「我喜欢的音乐」**——不在里面就是未收藏；点一下，
// 平台账号（有收藏能力时）和 Folia 一起加进去（或一起移除）。平台账号里已经有这首收藏时
// 不再向平台发请求，只把它补进 Folia（见 platformAlreadyLikedPress）。没有账号收藏能力的音源和本地歌
// 只进 Folia；Navidrome 的星标也跟 Folia 同步。
// 按钮只负责显示 isUnifiedSongLiked 和调用 pressUnifiedSongLike，不再各写一份口径。

const navidromePresses = createLikePresses({ name: 'navidrome' });
// Folia 这一半也要按歌串行：连按时最后一次想要的状态才是最终写进「我喜欢的音乐」的状态。
const foliaPresses = createLikePresses({ name: 'folia' });

const foliaLiked = (song: SongResult): boolean => {
    const { favoriteKeys } = useFoliaPlaylistsStore.getState();
    return getUnifiedLikeKeys(song).some(key => favoriteKeys.has(key));
};

/** 这颗红心该不该点亮：只看 Folia「我喜欢的音乐」里有没有这首歌。 */
export const isUnifiedSongLiked = (song: SongResult | null | undefined): boolean => (
    Boolean(song && foliaLiked(song))
);

/**
 * 写进 Folia：加进去时用线上原曲身份（本地下载曲也认探索页那颗心）；移出去时把这首歌的
 * 所有别名键一次清掉，免得旧的 local: 条目留下让红心又亮起来。
 */
const setFoliaLike = async (song: SongResult, wanted: boolean): Promise<void> => {
    if (wanted) {
        await setFoliaSongFavorite(getLikeIdentitySong(song), true);
        return;
    }
    await unsetFoliaSongFavorites(getUnifiedLikeKeys(song));
};

/** Folia 那一半的写入不挡住平台的即时回执：失败只记日志，平台结果仍是这次点击的结果。 */
const syncFolia = (song: SongResult, wanted: boolean): void => {
    const press = foliaPresses.press(getUnifiedLikeKey(song), wanted, async (liked, signal) => {
        if (signal.aborted) return;
        await setFoliaLike(song, liked);
    });
    void press.settled.then(outcome => {
        if (!outcome.ok) console.warn('[Like] Failed to sync the Folia favorite playlist', outcome.error);
    });
};

/** 没有平台收藏能力（或用户设了只进 Folia）的歌：串行写入，连按也不会一进一出错。 */
const foliaOnlyPress = (song: SongResult, wanted: boolean): LikePress => {
    const press = foliaPresses.press(getUnifiedLikeKey(song), wanted, async (liked, signal) => {
        if (signal.aborted) return;
        await setFoliaLike(song, liked);
    });
    return {
        wanted,
        joined: press.joined,
        settled: press.settled.then(outcome => (
            outcome.ok ? { ok: true, liked: outcome.liked } : { ok: false, error: outcome.error, confirmed: outcome.confirmed }
        )),
    };
};

/**
 * 平台账号里已经有这首：收藏只把它补进 Folia「我喜欢的音乐」，不再向平台发一次收藏请求。
 * 返回的 press 直接算成功（平台那边本来就是收藏状态），这样调用方等到的结果和真发过一次一样。
 */
const platformAlreadyLikedPress = (wanted: boolean): LikePress => ({
    wanted,
    joined: false,
    settled: Promise.resolve({ ok: true, liked: wanted }),
});

/** 红心按一下：返回想要的新状态、是不是并进了正在进行的请求，以及请求的结果。 */
export const pressUnifiedSongLike = (song: SongResult): LikePress => {
    const wanted = !isUnifiedSongLiked(song);

    if (isNavidromePlaybackSong(song)) {
        const carrier = resolveNavidromePlaybackCarrier(song);
        if (!carrier) return foliaOnlyPress(song, wanted);
        const songId = carrier.navidromeData.id;
        // 服务器上已经打了星标就不再发一次 star：点这颗心只是把它补进 Folia。
        if (wanted && useLibraryStore.getState().starredNavidromeSongIds.has(songId)) {
            console.info('[Like] Navidrome already has the star; only adding it to the Folia favorite playlist');
            syncFolia(song, true);
            return platformAlreadyLikedPress(true);
        }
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
        // 账号里已经收藏过这首（缓存里记着的收藏）：不再向平台发收藏请求，只补进 Folia。
        // 批量收藏也一样，一次点几十首时不会把已经收过的再发一遍。
        if (wanted && omni.isSongLiked(song)) {
            console.info('[Like] the account already has this song; only adding it to the Folia favorite playlist');
            syncFolia(song, true);
            return platformAlreadyLikedPress(true);
        }
        const press = omni.pressSongLike(song, wanted);
        syncFolia(song, wanted);
        return press;
    }

    return foliaOnlyPress(song, wanted);
};
