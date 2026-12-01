import type { Line } from '../../types';

// src/karaoke/finish/visibleLines.ts
// 完成页只列成品对应的那一段歌词：区间与录制首尾一致，只要跟区间有交集的句子都算。
// 不按「有没有成绩」筛：唱了但没打上分的句子要照常出现（行末显示「未唱」）。

const EPSILON_SEC = 0.05;

/** 返回落在 [fromSec, toSec] 内的歌词行下标；toSec 是原曲时间上的成品结束点。 */
export const visibleLinesOf = (
    lines: readonly Line[],
    fromSec: number,
    toSec: number,
): number[] => {
    const from = Number.isFinite(fromSec) ? fromSec : 0;
    const to = Number.isFinite(toSec) ? toSec : from;
    const indices: number[] = [];
    lines.forEach((line, index) => {
        if (line.endTime >= from - EPSILON_SEC && line.startTime <= to + EPSILON_SEC) indices.push(index);
    });
    return indices;
};
