// src/karaoke/record/autoAlign.ts
// 自动对齐：把这条 take 的人声与「原唱人声」（分轨的第 6/7 声道）按能量包络做归一化互相关，
// 先整曲求一个粗偏移，再在每行歌词区间里细搜。纯数组运算，不碰 Web Audio，node 里直接测。

/** 一行歌词在歌曲时间轴上的区间；`index` 是它在歌词数组里的下标，回传时原样带回。 */
export type AlignLine = { index: number; start: number; end: number };

/** 一段按行附加的平移：`fromSec`–`toSec` 内的人声再挪 `shiftSec`（正数 = 往后挪）。
 *  对齐表里「唱晚了」的句子要取负值，跟整曲 `-delayMs` 同一方向，不能越修越晚。 */
export type LineOffset = { fromSec: number; toSec: number; shiftSec: number };

export type AlignResult = {
    /** 整曲偏移：人声比原唱晚多少毫秒。正值与 `delayMs` 同向（评分端 micTime = lyricTime - delay）。 */
    globalMs: number;
    /** 逐行残差（相对整曲偏移）；只收信得过的行，其余行按整曲偏移处理。 */
    perLine: Array<{ lineIndex: number; offsetMs: number }>;
    /** 整曲互相关的峰值（0..1），调用方用它决定要不要提示「参考不足」。 */
    confidence: number;
};

const DEFAULT_HOP_MS = 10;
/** 整曲搜索范围 ±600 ms（对标全民 K 歌的延迟面板）。 */
const GLOBAL_RANGE_MS = 600;
/** 逐行细搜范围：整曲偏移 ±150 ms。 */
const LINE_RANGE_MS = 150;
/** 峰值不够可信时不给结果（分离原唱带伪影，包络峰不锐）。 */
const MIN_CONFIDENCE = 0.3;
/** 逐行结果要明显好过整曲偏移才收，免得把噪声当成句子级偏差。 */
const LINE_GAIN = 0.05;

/** 1 ms 级能量包络：逐 hop 的 RMS。两条信号用同一个 hop，滞后差才能直接换算成毫秒。 */
export const envelopeOf = (signal: Float32Array, rate: number, hopMs = DEFAULT_HOP_MS): Float32Array => {
    const hop = Math.max(1, Math.round(rate * hopMs / 1000));
    const frames = Math.floor(signal.length / hop);
    const envelope = new Float32Array(Math.max(0, frames));
    for (let frame = 0; frame < frames; frame += 1) {
        let power = 0;
        const base = frame * hop;
        for (let i = 0; i < hop; i += 1) {
            const sample = signal[base + i];
            power += sample * sample;
        }
        envelope[frame] = Math.sqrt(power / hop);
    }
    return envelope;
};

/**
 * 归一化互相关：`lag` 为正表示 vocal 比 reference 晚。只比两条都覆盖到的区间，先去掉各自均值，
 * 静音段不会因为绝对值低就拉低相关。
 */
const correlationAt = (
    vocal: Float32Array,
    reference: Float32Array,
    lag: number,
    from: number,
    to: number,
): number => {
    const start = Math.max(from, lag, 0);
    const end = Math.min(to, vocal.length, reference.length + lag);
    const count = end - start;
    if (count < 3) return 0;
    let vSum = 0;
    let rSum = 0;
    for (let i = start; i < end; i += 1) {
        vSum += vocal[i];
        rSum += reference[i - lag];
    }
    const vMean = vSum / count;
    const rMean = rSum / count;
    let dot = 0;
    let vPower = 0;
    let rPower = 0;
    for (let i = start; i < end; i += 1) {
        const v = vocal[i] - vMean;
        const r = reference[i - lag] - rMean;
        dot += v * r;
        vPower += v * v;
        rPower += r * r;
    }
    if (vPower <= 1e-12 || rPower <= 1e-12) return 0;
    return dot / Math.sqrt(vPower * rPower);
};

type Peak = { lag: number; score: number; runnerUp: number };

/** 在 `[low, high]` 帧滞后范围里找相关峰，同时记下「除掉峰附近」的第二高分用于判可信度。 */
const searchPeak = (
    vocal: Float32Array,
    reference: Float32Array,
    low: number,
    high: number,
    from: number,
    to: number,
): Peak => {
    const scores: Array<{ lag: number; score: number }> = [];
    for (let lag = low; lag <= high; lag += 1) {
        scores.push({ lag, score: correlationAt(vocal, reference, lag, from, to) });
    }
    scores.sort((a, b) => b.score - a.score);
    const best = scores[0] ?? { lag: 0, score: 0 };
    // 峰附近 ±3 帧（30 ms）都算同一个峰，不算第二候选。
    const runner = scores.find(item => Math.abs(item.lag - best.lag) > 3)?.score ?? 0;
    return { lag: best.lag, score: best.score, runnerUp: runner };
};

const median = (values: readonly number[]): number => {
    if (values.length === 0) return 0;
    const sorted = [...values].sort((a, b) => a - b);
    return sorted[sorted.length >> 1];
};

/**
 * 整曲 + 逐行的偏移估计。`vocal` 是本条 take 的人声（按歌曲时间轴、未做延迟补偿），
 * `reference` 是原唱人声。返回 null 表示两条信号对不上（没唱、参考带太脏、或整段静音）。
 *
 * 逐行只搜 ±150 ms 的残差，检索窗取该行歌词区间；行内能量太薄或峰不锐的行不单列，
 * 交给整曲偏移处理（宁可不给，也不给一个把整句推歪的值）。
 */
export const estimateAlignment = (
    vocal: Float32Array,
    reference: Float32Array,
    rate: number,
    lines: readonly AlignLine[],
    hopMs = DEFAULT_HOP_MS,
): AlignResult | null => {
    const vocalEnvelope = envelopeOf(vocal, rate, hopMs);
    const referenceEnvelope = envelopeOf(reference, rate, hopMs);
    const length = Math.min(vocalEnvelope.length, referenceEnvelope.length);
    if (length < 20) return null;
    const v = vocalEnvelope.subarray(0, length);
    const r = referenceEnvelope.subarray(0, length);

    const range = Math.round(GLOBAL_RANGE_MS / hopMs);
    const all: number[] = [];
    for (let lag = -range; lag <= range; lag += 1) all.push(correlationAt(v, r, lag, 0, length));
    const global = searchPeak(v, r, -range, range, 0, length);
    if (global.score < MIN_CONFIDENCE) return null;
    // 峰要明显高过中位数：纯噪声也会有一个最高点，但它不会比整体高出一截。
    if (global.score - median(all) < 0.12) return null;
    const confidence = global.score;

    const perLine: Array<{ lineIndex: number; offsetMs: number }> = [];
    const windowFrames = Math.round(LINE_RANGE_MS / hopMs);
    const globalLag = global.lag;
    lines.forEach((line) => {
        const from = Math.max(0, Math.round(line.start * 1000 / hopMs));
        const to = Math.min(length, Math.round(line.end * 1000 / hopMs));
        // 短于 250 ms 的行没有足够包络形状可对，别硬搜。
        if (to - from < Math.round(250 / hopMs)) return;
        const best = searchPeak(v, r, globalLag - windowFrames, globalLag + windowFrames, from, to);
        const baseline = correlationAt(v, r, globalLag, from, to);
        if (best.score < 0.35 || best.score < baseline + LINE_GAIN) return;
        const offsetMs = (best.lag - globalLag) * hopMs;
        if (Math.abs(offsetMs) < 5) return;
        perLine.push({ lineIndex: line.index, offsetMs });
    });

    return { globalMs: globalLag * hopMs, perLine, confidence };
};

/** 逐行偏移 → `buildVocalTrack` 用的时间区间平移表。offsetMs 正数表示唱晚了，
 *  要往回挪同样的量；符号与整曲的 `-delayMs` 保持一致。 */
export const lineOffsetsOf = (
    result: AlignResult,
    lines: readonly AlignLine[],
): LineOffset[] => {
    const windows = new Map(lines.map(line => [line.index, line]));
    const offsets: LineOffset[] = [];
    result.perLine.forEach(({ lineIndex, offsetMs }) => {
        const line = windows.get(lineIndex);
        if (!line || Math.abs(offsetMs) < 1) return;
        offsets.push({ fromSec: line.start, toSec: line.end, shiftSec: -offsetMs / 1000 });
    });
    return offsets.sort((a, b) => a.fromSec - b.fromSec);
};
