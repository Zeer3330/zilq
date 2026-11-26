import type { SongResult } from '../../types';
import { usePlaybackStore, setPlayQueue } from '../../stores/usePlaybackStore';
import { applyQueueAddBehavior } from '../../utils/queueAddBehavior';
import { getPlaybackSongKey } from '../../utils/appPlaybackGuards';

// src/services/playback/explorePlayback.ts
// 探索页歌曲栏的播放桥：三个入口直接调这里，不必把回调穿过
// App→surfaceProps→port→Grid3D→ExploreSurface→Shelf 这条长链。
//
// 只有一条播放队列（usePlaybackStore.playQueue），没有命名/默认之分：
//   - 播放整栏：把整栏歌曲插入播放队列（按用户的「加入队列」设置决定插到下一首或末尾）
//   - 下一首播放：插到当前曲正后面，不切歌
//   - 直接播放：插进队列并从该曲播起
// 插入与插队播放要装载音频/写 toast，由 App 在启动时注册对应的控制器函数。

type AddSongsToQueue = (songs: SongResult[]) => number;
type AddAndPlay = (song: SongResult) => void;

let addSongsToQueue: AddSongsToQueue | null = null;
let addAndPlay: AddAndPlay | null = null;

/** App 启动时注册：批量入队、插队播放两个真正动到队列的函数。 */
export const registerExplorePlayback = (add: AddSongsToQueue, addPlay: AddAndPlay): void => {
    addSongsToQueue = add;
    addAndPlay = addPlay;
};

/**
 * 「播放整栏」：把整栏所有歌曲插入播放队列。
 * 不新建队列、不清空当前队列——按用户在设置里选的「加入播放队列」位置（下一首 / 末尾）插进去。
 */
export const playWholeSection = (songs: SongResult[]): void => {
    if (songs.length === 0 || !addSongsToQueue) return;
    addSongsToQueue(songs);
};

/**
 * 「下一首播放」：把这首歌插到当前队列里正在播那首的正后面，不切歌、不改当前播放。
 * 强制插下一首，不跟随「加入队列」偏好（那个偏好管的是普通入队入口）。
 */
export const playNextInQueue = (song: SongResult): void => {
    if (isUnusable(song)) return;
    const state = usePlaybackStore.getState();
    const playQueue = state.playQueue;
    const currentSong = state.currentSong;
    if (currentSong && getPlaybackSongKey(currentSong) === getPlaybackSongKey(song)) return;
    const { nextQueue, changed } = applyQueueAddBehavior({ queue: playQueue, songs: [song], currentSong, behavior: 'next' });
    if (changed) setPlayQueue(nextQueue);
};

/** 「直接播放」：插进队列并从该曲开始播，复用宿主的插队播放实现。 */
export const playNowInQueue = (song: SongResult): void => {
    if (isUnusable(song) || !addAndPlay) return;
    addAndPlay(song);
};

const isUnusable = (song: SongResult): boolean => {
    const value = song as SongResult & { unavailable?: boolean };
    return Boolean(value?.unavailable);
};
