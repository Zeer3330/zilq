// src/karaoke/record/vocalTimeline.ts
// K 歌人声的时间轴：录音时只存「AudioContext 的 frame 号 + PCM」，导出时用锚点换算成歌曲时间。
// 锚点来自分轨 worklet 在音频线程里取到的 (音乐位置, 音频时钟) 对，所以换算不受主线程抖动和 seek 落地影响。
// 这里是纯函数，不碰 Web Audio，单测直接跑。

export type VocalChunk = {
    /** 这块第一个采样在 AudioContext 里的绝对帧号。 */
    from: number;
    /** Int16 单声道。 */
    data: Int16Array;
};

/** 一段播放的起点：音频时钟第 `frame` 帧对应歌曲第 `songSec` 秒。 */
export type VocalAnchor = { frame: number; songSec: number };

/** 在第 `atChunk` 块之前清掉 `cutSec` 之后的人声 —— 往回跳时丢弃旧录音的语义。 */
export type VocalTrim = { atChunk: number; cutSec: number };

/** 这一帧落在歌曲的哪一秒。锚点之前（还没有任何一次起播）返回 null。 */
export const songSecOfFrame = (
    anchors: readonly VocalAnchor[],
    frame: number,
    sampleRate: number,
): number | null => {
    let found: VocalAnchor | null = null;
    for (let i = 0; i < anchors.length; i += 1) {
        if (anchors[i].frame > frame) break;
        found = anchors[i];
    }
    if (!found) return null;
    return found.songSec + (frame - found.frame) / sampleRate;
};

export type VoiceRange = { start: number; end: number };

/**
 * 这条人声里真正有声音的首尾，**不含余量**（留多少由调用方按用途决定）。
 * 整首没唱（或只有底噪）时返回 null。阈值取「峰值的 2%」与「−46 dBFS」里较大的那个：
 * 纯底噪不会被当成「唱过」，弱唱也不会因为绝对值小就被切掉。
 */
export const voiceRangeOf = (track: Float32Array, rate: number): VoiceRange | null => {
    let peak = 0;
    for (let i = 0; i < track.length; i += 1) {
        const level = Math.abs(track[i]);
        if (level > peak) peak = level;
    }
    if (peak <= 0) return null;
    const threshold = Math.max(0.005, peak * 0.02);
    let first = -1;
    let last = -1;
    for (let i = 0; i < track.length; i += 1) {
        if (Math.abs(track[i]) <= threshold) continue;
        if (first < 0) first = i;
        last = i;
    }
    if (first < 0) return null;
    return { start: first / rate, end: last / rate };
};

export type VocalTrackRequest = {
    chunks: readonly VocalChunk[];
    anchors: readonly VocalAnchor[];
    trims: readonly VocalTrim[];
    durationSec: number;
    /** 块本身的采样率（AudioContext 的，通常 48 kHz）。 */
    sourceRate: number;
    /** 导出的采样率。 */
    rate: number;
    /** 整体平移：-采集延迟。麦克风比歌曲时间慢多少，就往回挪多少。 */
    shiftSec: number;
    /** 按句附加的对齐偏移：块起点落在哪一句，就再挪这一句的量（正数 = 往后挪）。
     *  自动对齐对唱晚的句子给负值，把它往回拉。 */
    lineOffsets?: readonly { fromSec: number; toSec: number; shiftSec: number }[];
};

/** 块起点所在行附加的偏移；不在任何行里返回 0。 */
const lineShiftAt = (
    offsets: readonly { fromSec: number; toSec: number; shiftSec: number }[] | undefined,
    songSec: number,
): number => {
    if (!offsets || offsets.length === 0) return 0;
    for (const offset of offsets) {
        if (songSec >= offset.fromSec && songSec < offset.toSec) return offset.shiftSec;
    }
    return 0;
};

/**
 * 把按帧号存的人声拼成一条与歌曲等长的单声道轨。
 * 后到的块覆盖先到的（同一条时间轴上重唱以最新一次为准），`trims` 负责把往回跳之前录的尾巴清掉。
 * 块与导出采样率不同时用线性插值，比旧的最近邻少一点混叠。
 */
export const buildVocalTrack = (request: VocalTrackRequest): Float32Array => {
    const { chunks, anchors, trims, durationSec, sourceRate, rate, shiftSec, lineOffsets } = request;
    const frames = Math.max(0, Math.ceil(durationSec * rate));
    const out = new Float32Array(frames);
    if (frames === 0) return out;
    const ratio = sourceRate / rate;
    let trimAt = 0;

    const applyTrim = (cutSec: number) => {
        const from = Math.max(0, Math.round(cutSec * rate));
        if (from < frames) out.fill(0, from);
    };

    for (let index = 0; index < chunks.length; index += 1) {
        while (trimAt < trims.length && trims[trimAt].atChunk <= index) {
            applyTrim(trims[trimAt].cutSec);
            trimAt += 1;
        }
        const chunk = chunks[index];
        const song = songSecOfFrame(anchors, chunk.from, sourceRate);
        if (song === null) continue;
        // 整曲延迟 + 这一句自己的残差。块跨行时按块起点归属（误差上界 = 块长，P2-1 的约定）。
        const startFrame = Math.round((song + shiftSec + lineShiftAt(lineOffsets, song)) * rate);
        const count = Math.ceil(chunk.data.length / ratio);
        for (let k = 0; k < count; k += 1) {
            const at = startFrame + k;
            if (at >= frames) break;
            if (at < 0) continue;
            const position = k * ratio;
            const low = Math.floor(position);
            const fraction = position - low;
            const first = chunk.data[low] ?? 0;
            const second = low + 1 < chunk.data.length ? chunk.data[low + 1] : first;
            out[at] = (first + (second - first) * fraction) / 32768;
        }
    }
    // 录到这里就结束了（往回跳之后没再唱）：剩下的裁剪仍然要生效，否则旧的尾巴会留在成品里。
    while (trimAt < trims.length) {
        applyTrim(trims[trimAt].cutSec);
        trimAt += 1;
    }
    return out;
};
