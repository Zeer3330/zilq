import { renderReverbWet } from '../reverb';
import { presetOf } from '../presets';
import type { VocalPresetId } from '../presets/presetTypes';
import type { KaraokeReverb } from '../karaokeTake';
import type { VocalDenoiseMode } from './vocalDenoise';

/** 立体声湿声：左右各一条，与干声等长。 */
export type StereoWet = { left: Float32Array; right: Float32Array };
import { gainToTarget, measureLufs } from './loudness';

// src/karaoke/record/mixStems.ts
// 成品的可调部分：两条已经对齐、已经裁好的轨（伴奏 + 人声），加上人声音量、伴奏音量、混响。
// 解码、按帧拼人声、降噪、定区间都在 KaraokeRecorder.prepareStems 里只做一次；
// 这里只做几次数组加法，完成页拖滑杆时能立刻听到变化。混响湿声按档缓存，切档也几乎不花时间。

export type MixStems = {
    /** 成品裁掉的头部长度（原曲秒）：歌词行是原曲时间，试听位置要加回它。 */
    clipStartSec: number;
    backing: AudioBuffer;
    /** 单声道，与 backing 等长。 */
    vocal: AudioBuffer;
    /** 每个「preset × 混响档」的立体声湿声只算一次；键为 `<presetId>:<reverb>`。 */
    reverbWet: Map<string, StereoWet>;
    /** 原唱人声 RMS / 伴奏 RMS，给完成页设声伴比初值；无原唱参考时为 null。 */
    referenceRatio: number | null;
};

/**
 * 按原唱的声伴比设初值：人声增益与伴奏增益按平方根对半分担，比值等于 referenceRatio，
 * 总电平大致不变。两者都钳在 0.5…1.5，极端参考不会把推子推飞。无参考或缺值时原样返回。
 */
export const initialGainsFromRatio = (ratio: number | null): { vocalGain: number; backingGain: number } => {
    if (ratio === null || !Number.isFinite(ratio) || ratio <= 0) return { vocalGain: 1, backingGain: 1 };
    const safe = Math.max(0.25, Math.min(4, ratio));
    const clamp = (value: number): number => Math.max(0.5, Math.min(1.5, value));
    const root = Math.sqrt(safe);
    return { vocalGain: clamp(root), backingGain: clamp(1 / root) };
};

export type MixParams = {
    delayMs: number;
    denoiseMode: VocalDenoiseMode;
    reverb: KaraokeReverb;
    /** 音效 preset：链参数已在准备阶段用掉，这里只决定混响湿声比例（P2-6）。 */
    presetId?: VocalPresetId;
    /** 0..2，1 为原样。 */
    vocalGain: number;
    /** 0..2，1 为原样。 */
    backingGain: number;
};

const clampGain = (value: number): number => (
    Number.isFinite(value) ? Math.max(0, Math.min(2, value)) : 1
);

/** 成品总线：−14 LUFS 目标、−1 dB 峰值上限。限幅用 tanh 软膝，与 worklet softLimit 同一思路。 */
export const TARGET_LUFS = -14;
export const LIMIT_CEILING = Math.pow(10, -1 / 20);
const LIMIT_KNEE = LIMIT_CEILING * 0.7;
/** 响度增益上限（+18 dB），避免给唱得极轻的素材抬出满屏底噪。 */
const MAX_BUS_GAIN = Math.pow(10, 18 / 20);

const softLimit = (x: number): number => {
    const level = x < 0 ? -x : x;
    if (level <= LIMIT_KNEE) return x;
    const room = LIMIT_CEILING - LIMIT_KNEE;
    const held = LIMIT_KNEE + room * Math.tanh((level - LIMIT_KNEE) / room);
    return x < 0 ? -held : held;
};

/**
 * 离线总线：先按测得的 LUFS 乘增益归一到 −14，再逐采样软限幅到 −1 dBFS。
 * 纯数组运算（不碰 Web Audio），单测能直接断言峰值不越界、静音不被抬噪。
 */
export const applyBus = (outLeft: Float32Array, outRight: Float32Array, rate: number): void => {
    const measured = measureLufs({ left: outLeft, right: outRight }, rate);
    const gain = Math.min(MAX_BUS_GAIN, gainToTarget(measured, TARGET_LUFS));
    const length = Math.min(outLeft.length, outRight.length);
    for (let i = 0; i < length; i += 1) {
        outLeft[i] = softLimit(outLeft[i] * gain);
        outRight[i] = softLimit(outRight[i] * gain);
    }
};

export type SampleMix = {
    outLeft: Float32Array;
    outRight: Float32Array;
    /** 已经对齐、已经裁好的人声。 */
    vocal: Float32Array;
    /** 与 vocal 等长的立体声混响湿声，没有混响时为 null。 */
    wet: StereoWet | null;
    backingLeft: Float32Array;
    backingRight: Float32Array;
    vocalGain: number;
    backingGain: number;
};

/** 纯数组混音：完成页拖滑杆时真正跑的那一遍，单独放出来好做数值回归。 */
export const mixSamples = (mix: SampleMix): void => {
    const { outLeft, outRight, vocal, wet, backingLeft, backingRight } = mix;
    const vocalGain = clampGain(mix.vocalGain);
    const backingGain = clampGain(mix.backingGain);
    const length = Math.min(outLeft.length, outRight.length, vocal.length, backingLeft.length, backingRight.length);
    for (let i = 0; i < length; i += 1) {
        // 湿声左右各加各的：真实 IR 有宽度，左右同一份单声道湿声会把混响压成脑袋中间。
        const voiceL = (vocal[i] + (wet ? wet.left[i] : 0)) * vocalGain;
        const voiceR = (vocal[i] + (wet ? wet.right[i] : 0)) * vocalGain;
        outLeft[i] = voiceL + backingLeft[i] * backingGain;
        outRight[i] = voiceR + backingRight[i] * backingGain;
    }
};

/** 按当前参数渲染成品。params.delayMs / denoise 只用在准备阶段，这里是快照完整性提示。 */
export const renderMix = async (stems: MixStems, params: MixParams): Promise<AudioBuffer> => {
    const { backing, vocal, reverbWet } = stems;
    const rate = backing.sampleRate;
    const length = Math.min(backing.length, vocal.length);
    const context = new OfflineAudioContext(2, length, rate);
    const out = context.createBuffer(2, length, rate);

    let wet: StereoWet | null = null;
    if (params.reverb !== 'off') {
        // P2-6：湿声按「preset × 混响档」缓存，切 preset 只重算这一项，链在准备阶段已经算好。
        const preset = presetOf(params.presetId);
        const key = `${preset.id}:${params.reverb}`;
        wet = reverbWet.get(key) ?? null;
        if (!wet) {
            wet = await renderReverbWet(vocal.getChannelData(0), rate, params.reverb, preset.reverb.wetScale);
            if (wet) reverbWet.set(key, wet);
        }
    }

    const outLeft = out.getChannelData(0);
    const outRight = out.getChannelData(1);
    mixSamples({
        outLeft,
        outRight,
        vocal: vocal.getChannelData(0),
        wet,
        backingLeft: backing.getChannelData(0),
        backingRight: backing.getChannelData(Math.min(1, backing.numberOfChannels - 1)),
        vocalGain: params.vocalGain,
        backingGain: params.backingGain,
    });
    // P0-4：混音之后过总线——响度归一 + 软限幅。混音本身仍是纯加法，回归测试不受影响。
    applyBus(outLeft, outRight, rate);
    return out;
};
