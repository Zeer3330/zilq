// src/services/stemMixer/mixBacking.ts
// K 歌导出用的完整伴奏：worklet 的块里原曲减人声就是伴奏（鼓+贝斯+其他）。
// 分轨调音台在 K 歌期间留下原曲与人声四个声道，跳转时不会中断这条完整的伴奏时间轴。

/** 与 worklet / 分轨任务一致。 */
const STEM_RATE = 44100;

/** 与 stemMixerTask 的 TO_INT16 一致：块按 ±2 满幅存。 */
const TO_INT16 = 32767 / 2;

export type CapturedBackingChunk = {
    /** 44.1 kHz 绝对采样位置。 */
    from: number;
    to: number;
    /** 顺序：原曲 L/R、鼓 L/R、贝斯 L/R、人声 L/R。 */
    channels: readonly Int16Array[];
};

export type BackingChannels = { left: Float32Array; right: Float32Array };
export type BackingSpan = { start: number; end: number };

/**
 * 整首伴奏只该填这些空档：录音 span 之外、整曲之内的区间。
 * 正常唱段由逐段录到的伴奏负责，不能被整首缓存覆盖，否则两段音会叠在一起。
 */
export const backingGapsOf = (
    spans: readonly BackingSpan[],
    durationSec: number,
): Array<readonly [number, number]> => {
    const gaps: Array<readonly [number, number]> = [];
    let cursor = 0;
    [...spans].sort((a, b) => a.start - b.start).forEach(({ start, end }) => {
        if (start > cursor) gaps.push([cursor, start]);
        cursor = Math.max(cursor, end);
    });
    if (cursor < durationSec) gaps.push([cursor, durationSec]);
    return gaps;
};

/** 把缓存的块还原成一条与原曲等长的伴奏；没有覆盖到的地方保持静音。 */
export const renderCapturedBacking = (
    chunks: readonly CapturedBackingChunk[],
    frames: number,
): BackingChannels => {
    const left = new Float32Array(Math.max(0, frames));
    const right = new Float32Array(Math.max(0, frames));
    const count = new Uint16Array(Math.max(0, frames));
    chunks.forEach(({ from, to, channels }) => {
        if (channels.length < 8) return;
        const originalLeft = channels[0];
        const originalRight = channels[1];
        const vocalsLeft = channels[6];
        const vocalsRight = channels[7];
        const start = Math.max(0, from);
        const end = Math.min(frames, to, from + originalLeft.length, from + originalRight.length, from + vocalsLeft.length, from + vocalsRight.length);
        for (let i = start; i < end; i += 1) {
            const l = (originalLeft[i] - vocalsLeft[i]) / TO_INT16;
            const r = (originalRight[i] - vocalsRight[i]) / TO_INT16;
            left[i] += Math.max(-1, Math.min(1, l));
            right[i] += Math.max(-1, Math.min(1, r));
            count[i] += 1;
        }
    });
    for (let i = 0; i < count.length; i += 1) {
        if (count[i] > 1) {
            left[i] /= count[i];
            right[i] /= count[i];
        }
    }
    return { left, right };
};

/** worklet 第二路直接回传的 PCM（设备采样率，通常 48 kHz）。 */
export type PcmBackingChunk = {
    from: number;
    to: number;
    left: Float32Array;
    right: Float32Array;
};

/** 把 worklet 回传的 PCM 按绝对采样位置拼成一条连续伴奏。 */
export const renderPcmBacking = (
    chunks: readonly PcmBackingChunk[],
    frames: number,
): BackingChannels => {
    const left = new Float32Array(Math.max(0, frames));
    const right = new Float32Array(Math.max(0, frames));
    const count = new Uint16Array(Math.max(0, frames));
    chunks.forEach(({ from, to, left: chunkLeft, right: chunkRight }) => {
        const start = Math.max(0, from);
        const end = Math.min(frames, to, from + chunkLeft.length, from + chunkRight.length);
        for (let i = start; i < end; i += 1) {
            left[i] += chunkLeft[i - from];
            right[i] += chunkRight[i - from];
            count[i] += 1;
        }
    });
    for (let i = 0; i < count.length; i += 1) {
        if (count[i] > 1) {
            left[i] /= count[i];
            right[i] /= count[i];
        }
    }
    return { left, right };
};

/** 原唱人声声道（第 6/7）的 RMS，只算有信号的块。给成品设声伴比初值用。 */export const vocalRmsOf = (
    chunks: readonly CapturedBackingChunk[],
): number => {
    let sum = 0;
    let count = 0;
    chunks.forEach(({ channels }) => {
        if (channels.length < 8) return;
        const left = channels[6];
        const right = channels[7];
        const length = Math.min(left.length, right.length);
        for (let i = 0; i < length; i += 1) {
            const l = left[i] / TO_INT16;
            const r = right[i] / TO_INT16;
            const level = l * l + r * r;
            if (level < 1e-8) continue;
            sum += level;
            count += 1;
        }
    });
    return count > 0 ? Math.sqrt(sum / count) : 0;
};

/**
 * 把缓存的块还原成一条与原曲等长的**原唱人声**（第 6/7 声道，取左右平均成单声道）。
 * 自动对齐拿它当参考：翻唱与同一段原唱做包络互相关，比拿整轨伴奏对更准。
 */
export const renderCapturedVocal = (
    chunks: readonly CapturedBackingChunk[],
    frames: number,
): Float32Array => {
    const out = new Float32Array(Math.max(0, frames));
    const count = new Uint16Array(Math.max(0, frames));
    chunks.forEach(({ from, to, channels }) => {
        if (channels.length < 8) return;
        const left = channels[6];
        const right = channels[7];
        const start = Math.max(0, from);
        const end = Math.min(frames, to, from + left.length, from + right.length);
        for (let i = start; i < end; i += 1) {
            out[i] += (left[i - from] / TO_INT16 + right[i - from] / TO_INT16) / 2;
            count[i] += 1;
        }
    });
    for (let i = 0; i < count.length; i += 1) {
        if (count[i] > 1) out[i] /= count[i];
    }
    return out;
};

export const BACKING_SAMPLE_RATE = STEM_RATE;
