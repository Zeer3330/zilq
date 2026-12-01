import type { Line } from '../types';
import { useKaraokeTakeStore } from './karaokeTake';

// src/karaoke/seekToLyric.ts
// 播放条拖拽和面板点歌词共用的跳转：都落到「某句歌词首字前 3 秒」。
// 3 秒是气口，也是录音的交接区 —— 跳转先截断人声时间轴，再让播放头过去。

export const PRE_ROLL_SEC = 3;

/** 一句歌词的起唱点：第一个字的时间，不用整行的 endTime。 */
export const firstCharStartOf = (line: Line | undefined): number =>
    line?.words[0]?.startTime ?? line?.startTime ?? 0;

export const lyricIndexAt = (lines: readonly Line[], timeSec: number): number => {
    let found = -1;
    for (let i = 0; i < lines.length; i += 1) {
        if (lines[i].startTime <= timeSec) found = i;
    }
    return found;
};

/** 返回实际播放头位置；index < 0 表示回到前奏 0:00。 */
export const seekKaraokeToLyric = (
    lines: readonly Line[],
    index: number,
    onSeek: (timeSec: number) => void,
): number => {
    const line = index >= 0 ? lines[index] : undefined;
    const target = line ? Math.max(0, firstCharStartOf(line) - PRE_ROLL_SEC) : 0;
    useKaraokeTakeStore.getState().trimVocalAt(target);
    onSeek(target);
    return target;
};

export const seekKaraokeToTime = (
    lines: readonly Line[],
    timeSec: number,
    onSeek: (timeSec: number) => void,
): number => seekKaraokeToLyric(lines, lyricIndexAt(lines, timeSec), onSeek);
