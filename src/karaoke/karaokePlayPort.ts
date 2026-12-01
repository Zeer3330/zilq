import type { SongResult } from '../types';

import { useKaraokeStore } from './useKaraokeStore';

// src/karaoke/karaokePlayPort.ts
// 「点一首歌去唱」的播放口。导航页不碰 usePlaybackStore 内部：App 在挂载时把 playSong 登记进来，
// 这里只做「先让播放器载入这首歌，再进 K 歌会话」。没登记（App 未挂载/测试环境）时返回 false，
// 调用方据此提示，不偷偷退化成直接改 store。

type PlaySong = (song: SongResult) => Promise<void>;

let play: PlaySong | null = null;

export const registerKaraokePlayPort = (handler: PlaySong | null): (() => void) => {
    if (handler === null) {
        play = null;
        return () => {};
    }
    const previous = play;
    play = handler;
    return () => {
        if (play === handler) play = previous;
    };
};

/** `sing` 为真：载入后直接进 K 歌；为假：只播放（推荐行的「播放」动作）。 */
export const playKaraokeSong = async (song: SongResult, sing = true): Promise<boolean> => {
    if (!play) return false;
    await play(song);
    if (sing) useKaraokeStore.getState().enterKaraoke();
    return true;
};
