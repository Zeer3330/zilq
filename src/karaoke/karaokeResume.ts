import type { SongResult } from '../types';
import { isSamePlaybackSong } from '../utils/appPlaybackGuards';

// src/karaoke/karaokeResume.ts
// 「进 K 歌之前听到哪儿」的备忘。K 歌一律从 0:00 开始录（docs/karaoke-plan.md §11.1），
// 结算流程结束后要回到这个位置继续听。
//
// 只记内存、一次会话一份；歌换了就作废 —— 旧歌的秒数不能拿去跳新歌。中途退场不回溯：
// 唱到一半点退出，把播放头拽回进 K 歌前的位置反而丢了用户当下听到的地方。

export type KaraokeResumePoint = {
    song: SongResult;
    timeSec: number;
};

let point: KaraokeResumePoint | null = null;
/** 这次退出要不要回到备忘的位置：只有结算流程（关闭结算卡、「完成」）会提这个要求。 */
let requested = false;

/** 进会话时记一次。没有歌（没有可回的位置）时不留备忘。 */
export const rememberResumePoint = (song: SongResult | null, timeSec: number): void => {
    requested = false;
    point = song && Number.isFinite(timeSec) ? { song, timeSec: Math.max(0, timeSec) } : null;
};

/** 结算流程结束：退出后回到备忘的位置继续播放。 */
export const requestResumePoint = (): void => {
    requested = true;
};

/**
 * 取走并清空备忘。没提过要求、或此刻放的已经不是记下的那首（会话里换过歌）时返回 null，
 * 备忘同样被丢掉。
 */
export const takeResumePoint = (song: SongResult | null): KaraokeResumePoint | null => {
    const taken = requested ? point : null;
    requested = false;
    point = null;
    if (!taken || !isSamePlaybackSong(taken.song, song)) return null;
    return taken;
};
