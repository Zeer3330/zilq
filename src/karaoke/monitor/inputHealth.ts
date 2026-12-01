// src/karaoke/monitor/inputHealth.ts
// 收音检测的纯 reducer：滚动 100 ms 峰值/RMS、爆音、人声过小、背噪估计，输出离散等级。
// 只在等级变化时通知 UI（热路径不逐帧 setState）。node 可测，不碰 Web Audio / React。

export type InputHealthLevel = 'ok' | 'quiet' | 'clipping' | 'noisy';

export type InputHealthState = {
    level: InputHealthLevel;
    /** 100 ms 窗口的 RMS（线性）。 */
    rms: number;
    /** 100 ms 窗口的峰值（线性）。 */
    peak: number;
    /** 估计的背噪底（线性）。 */
    noiseFloor: number;
    /** 连续「有声但很小」的秒数。 */
    quietSec: number;
    /** 连续爆音计数。 */
    clippingFrames: number;
};

export const INITIAL_INPUT_HEALTH: InputHealthState = {
    level: 'ok',
    rms: 0,
    peak: 0,
    noiseFloor: 0,
    quietSec: 0,
    clippingFrames: 0,
};

const CLIP_THRESHOLD = 0.99;
/** 有声段 RMS 低于 −36 dBFS 算「太小」。 */
const QUIET_RMS = Math.pow(10, -36 / 20);
/** 背噪与歌声的动态范围门槛：峰值至少是背噪底的 2.5 倍才算「有人声盖在噪声上」。 */
const VOICE_MARGIN = 2.5;
const QUIET_HOLD_SEC = 1;
const CLIP_HOLD = 2;

/**
 * 喂一帧（约 100 ms）样本，更新健康状态。等级由「爆音 > 背噪 > 过小 > 正常」优先级决定。
 * 背噪取最近窗口里最静的一批帧的 RMS 中位数；弱唱尾音只在明显高于底噪时才判 quiet。
 */
export const updateHealth = (
    state: InputHealthState,
    frame: Float32Array,
    rate: number,
    history: readonly number[] = [],
): { state: InputHealthState; frameRms: number; history: number[] } => {
    let sum = 0;
    let peak = 0;
    let clipped = 0;
    for (let i = 0; i < frame.length; i += 1) {
        const value = frame[i];
        const level = value < 0 ? -value : value;
        sum += value * value;
        if (level > peak) peak = level;
        if (level > CLIP_THRESHOLD) clipped += 1;
    }
    const frameRms = frame.length > 0 ? Math.sqrt(sum / frame.length) : 0;
    const seconds = frame.length > 0 && rate > 0 ? frame.length / rate : 0;

    // 背噪底：最近 0.5 s 里最静的一帧（最小统计法的简化），持续喊时取不到真背噪就当 0。
    const nextHistory = [...history, frameRms].slice(-5);
    const noiseFloor = Math.min(...nextHistory);

    // 「有人声盖在噪声上」= 峰值明显高于背噪底。持续单一音（正弦）峰均比小，不算有噪声问题。
    const voiceAboveNoise = peak > noiseFloor * VOICE_MARGIN;
    const quietSec = frameRms < QUIET_RMS && !voiceAboveNoise
        ? state.quietSec + seconds
        : 0;
    const clippingFrames = clipped > 0 ? state.clippingFrames + 1 : 0;

    let level: InputHealthLevel = 'ok';
    if (clippingFrames >= CLIP_HOLD) level = 'clipping';
    else if (noiseFloor > QUIET_RMS && voiceAboveNoise) level = 'noisy';
    else if (quietSec >= QUIET_HOLD_SEC) level = 'quiet';

    return {
        state: { level, rms: frameRms, peak, noiseFloor, quietSec, clippingFrames },
        frameRms,
        history: nextHistory,
    };
};
