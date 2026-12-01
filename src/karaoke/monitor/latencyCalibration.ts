// src/karaoke/monitor/latencyCalibration.ts
// 环回延迟校准的纯信号部分：生成脉冲串、从录回的信号里估总延迟。不碰 Web Audio，node 可单测。
// 输出 + 采集的总延迟才是成品该补的量（见 docs/karaoke-plan.md §16.1），只能实测，不能靠驱动报告。

/** 脉冲串参数：5 ms 的 Hann 窗正弦 burst，间隔 250 ms，共 6 个，峰值 −6 dBFS。 */
const BURST_SEC = 0.005;
const BURST_FREQ_HZ = 1000;
const CLICK_PEAK = Math.pow(10, -6 / 20);
const MAX_LAG_MS = 800;
/** 归一化互相关低于这个值，或峰不够尖，都当「没测到」返回 null，不把噪声峰当成校准值。 */
const MIN_PEAK_CORRELATION = 0.25;
const MIN_PEAK_SNR = 3;

/**
 * 生成校准用的短脉冲串。间隔足够宽（250 ms），录回后每条 click 都能独立分辨。
 * 正弦载频取 1 kHz：落在人声与伴奏能量都较低、手机/电脑喇叭都能放的区间。
 */
export const makeClickTrain = (rate: number, count = 6, intervalSec = 0.25): Float32Array<ArrayBuffer> => {
    if (!Number.isFinite(rate) || rate <= 0 || count <= 0) return new Float32Array(0);
    const burstFrames = Math.max(2, Math.round(BURST_SEC * rate));
    const intervalFrames = Math.max(burstFrames, Math.round(intervalSec * rate));
    const length = intervalFrames * (count - 1) + burstFrames;
    const out = new Float32Array(length);
    for (let click = 0; click < count; click += 1) {
        const base = click * intervalFrames;
        for (let i = 0; i < burstFrames; i += 1) {
            const window = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (burstFrames - 1)));
            out[base + i] = CLICK_PEAK * window * Math.sin((2 * Math.PI * BURST_FREQ_HZ * i) / rate);
        }
    }
    return out;
};

/** 1 ms hop 的能量包络：延迟搜索在包络上做，比逐样本互相关便宜两个数量级。 */
const energyEnvelope = (signal: Float32Array, hop: number): Float32Array => {
    const frames = Math.ceil(signal.length / hop);
    const out = new Float32Array(frames);
    for (let i = 0; i < frames; i += 1) {
        const start = i * hop;
        const end = Math.min(signal.length, start + hop);
        let sum = 0;
        for (let j = start; j < end; j += 1) sum += signal[j] * signal[j];
        out[i] = sum;
    }
    return out;
};

/**
 * 估计录回信号相对参考脉冲串的滞后（毫秒，正数 = 录回的更晚）。
 * 在 ±800 ms 范围内对两条 1 ms 能量包络做归一化互相关，取峰；峰不明显返回 null。
 */
export const estimateOffsetMs = (
    recorded: Float32Array,
    reference: Float32Array,
    rate: number,
): number | null => {
    if (!Number.isFinite(rate) || rate <= 0 || recorded.length === 0 || reference.length === 0) return null;
    const hop = Math.max(1, Math.round(rate / 1000));
    const refEnv = energyEnvelope(reference, hop);
    const recEnv = energyEnvelope(recorded, hop);
    let refEnergy = 0;
    let recEnergy = 0;
    for (let i = 0; i < refEnv.length; i += 1) refEnergy += refEnv[i];
    for (let i = 0; i < recEnv.length; i += 1) recEnergy += recEnv[i];
    if (refEnergy <= 0 || recEnergy <= 0) return null;

    const maxLag = Math.min(MAX_LAG_MS, Math.max(refEnv.length, recEnv.length) - 1);
    if (maxLag < 1) return null;
    // 用两条包络的「总能量」做固定归一化，而不是每次只用重叠段。脉冲串是周期性的，
    // 重叠归一化会让只压中一两个 click 的大滞后也拿到接近 1 的分数；固定归一化让
    // 对齐 click 最多的那个滞后（也就是真实延迟）得分最高。
    let refNorm = 0;
    let recNorm = 0;
    for (let i = 0; i < refEnv.length; i += 1) refNorm += refEnv[i] * refEnv[i];
    for (let i = 0; i < recEnv.length; i += 1) recNorm += recEnv[i] * recEnv[i];
    if (refNorm <= 0 || recNorm <= 0) return null;
    const denominator = Math.sqrt(refNorm * recNorm);

    const correlations = new Float32Array(maxLag * 2 + 1);
    let bestIndex = 0;
    let bestCorrelation = -Infinity;
    for (let lag = -maxLag; lag <= maxLag; lag += 1) {
        let sumXY = 0;
        for (let i = 0; i < refEnv.length; i += 1) {
            const j = i + lag;
            if (j < 0 || j >= recEnv.length) continue;
            sumXY += refEnv[i] * recEnv[j];
        }
        const correlation = sumXY / denominator;
        correlations[lag + maxLag] = correlation;
        if (correlation > bestCorrelation) {
            bestCorrelation = correlation;
            bestIndex = lag + maxLag;
        }
    }
    if (bestCorrelation < MIN_PEAK_CORRELATION) return null;
    let mean = 0;
    for (let i = 0; i < correlations.length; i += 1) mean += correlations[i];
    mean /= correlations.length;
    let variance = 0;
    for (let i = 0; i < correlations.length; i += 1) {
        const diff = correlations[i] - mean;
        variance += diff * diff;
    }
    const stdDev = Math.sqrt(variance / correlations.length);
    if (stdDev <= 0 || (bestCorrelation - mean) / stdDev < MIN_PEAK_SNR) return null;
    return bestIndex - maxLag;
};
