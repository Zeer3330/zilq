// src/karaoke/karaokeTakeStats.ts
// 「我的」四张统计卡：从 take 记录聚合，纯函数、可单测。坏字段按 0 处理，不让一条脏记录拖垮整页。

export type TakeStatsInput = {
    score?: unknown;
    bestCombo?: unknown;
    durationMs?: unknown;
};

export type TakeStats = {
    count: number;
    averageScore: number;
    bestCombo: number;
    totalDurationMs: number;
};

const numberOrZero = (value: unknown): number => (
    typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : 0
);

export const aggregateTakeStats = (takes: readonly TakeStatsInput[]): TakeStats => {
    if (takes.length === 0) return { count: 0, averageScore: 0, bestCombo: 0, totalDurationMs: 0 };
    const scores = takes.map(take => numberOrZero(take.score));
    return {
        count: takes.length,
        averageScore: scores.reduce((sum, score) => sum + score, 0) / takes.length,
        bestCombo: Math.max(...takes.map(take => numberOrZero(take.bestCombo))),
        totalDurationMs: takes.reduce((sum, take) => sum + numberOrZero(take.durationMs), 0),
    };
};

/** 累计时长展示：不足一分钟只给秒，超过一小时给「x 小时 y 分」。 */
export const formatTakeDuration = (totalMs: number): string => {
    const minutes = Math.floor(totalMs / 60000);
    if (minutes < 60) return `${Math.round(totalMs / 1000)}s`;
    const hours = Math.floor(minutes / 60);
    const rest = minutes % 60;
    return rest === 0 ? `${hours}h` : `${hours}h ${rest}m`;
};
