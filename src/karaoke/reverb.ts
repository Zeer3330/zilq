import studioUrl from '../assets/ir/studio.wav?url';
import hallUrl from '../assets/ir/hall.wav?url';
import type { KaraokeReverb } from './karaokeTake';

// src/karaoke/reverb.ts
// 混响的冲激响应与离线渲染：耳返（实时）和成品（离线）共用同一组参数与同一份 IR，听感才对得上。
// 三档就是界面上的「关闭 / 录音棚 / 大厅」。IR 资产走 ?url 打包；加载失败退回合成 IR（保底不断声）。

type ReverbShape = {
    /** 冲激响应长度（保底合成 IR 用；真实 IR 由文件本身决定）。 */
    seconds: number;
    /** 衰减指数：越大尾音掉得越快（保底用）。 */
    decay: number;
    /** 湿声比例。 */
    wet: number;
    /** 资产 URL（?url 由 Vite 处理）。 */
    url: string;
};

export const REVERB_SHAPES: Record<Exclude<KaraokeReverb, 'off'>, ReverbShape> = {
    studio: { seconds: 0.8, decay: 2.6, wet: 0.14, url: studioUrl },
    hall: { seconds: 1.8, decay: 2.2, wet: 0.22, url: hallUrl },
};

/** 混响前的预延迟（秒）：直达声先出来，混响才不像糊在人声上。实时侧与离线侧同一值。 */
export const REVERB_PREDELAY_SEC = 0.018;

/** 湿声比例；关掉是 0。 */
export const reverbWet = (mode: KaraokeReverb): number => (
    mode === 'off' ? 0 : REVERB_SHAPES[mode].wet
);

/** 预延迟在该采样率下的帧数（纯换算，node 可测）。 */
export const preDelayFrames = (sampleRate: number): number => Math.round(REVERB_PREDELAY_SEC * sampleRate);

/** 早期反射的离散抽头（秒, 增益）与左右错位（秒）。保底 IR 也有宽度，不是单声道噪声。 */
const EARLY_REFLECTIONS: ReadonlyArray<readonly [number, number]> = [
    [0.011, 0.52], [0.019, 0.44], [0.027, 0.61], [0.038, 0.35],
    [0.047, 0.48], [0.056, 0.29], [0.068, 0.38], [0.079, 0.22],
];

/**
 * 保底合成 IR：早期反射抽头 + 指数衰减扩散尾 + 一阶低通阻尼。左右独立种子造宽度。
 * 真实资产加载失败时用，保证不断声；听感比原来的纯白噪声自然。
 */
export const createReverbImpulse = (
    context: BaseAudioContext,
    seconds: number,
    decay: number,
): AudioBuffer => {
    const length = Math.max(1, Math.round(seconds * context.sampleRate));
    const buffer = context.createBuffer(2, length, context.sampleRate);
    for (let channel = 0; channel < 2; channel += 1) {
        const data = buffer.getChannelData(channel);
        let seed = channel === 0 ? 1 : 7919;
        let lowpass = 0;
        for (let i = 0; i < length; i += 1) {
            seed = (seed * 1103515245 + 12345) & 0x7fffffff;
            const noise = (seed / 0x7fffffff) * 2 - 1;
            lowpass += 0.4 * (noise - lowpass);
            data[i] = lowpass * Math.pow(1 - i / length, decay);
        }
        EARLY_REFLECTIONS.forEach(([atSec, gain], index) => {
            const spread = (index % 2 === 0 ? -1 : 1) * 0.0006;
            const at = Math.round((atSec + (channel === 0 ? spread : -spread)) * context.sampleRate);
            if (at < length) data[at] += gain;
        });
    }
    return buffer;
};

/** 按 context 缓存解码后的 IR：同一条音频链反复换档不会重复 fetch / decode。 */
const impulseCache = new WeakMap<BaseAudioContext, Map<Exclude<KaraokeReverb, 'off'>, AudioBuffer>>();

/**
 * 加载（或合成）一条 IR。fetch/decode 失败时退回合成 IR，保证混响档永远有 buffer。
 * context 不同（耳返独立 context vs 成品 offline context）各自缓存一份。
 */
export const loadReverbImpulse = async (
    context: BaseAudioContext,
    mode: Exclude<KaraokeReverb, 'off'>,
): Promise<AudioBuffer> => {
    let perContext = impulseCache.get(context);
    if (!perContext) { perContext = new Map(); impulseCache.set(context, perContext); }
    const cached = perContext.get(mode);
    if (cached) return cached;

    const shape = REVERB_SHAPES[mode];
    let impulse: AudioBuffer | null = null;
    try {
        const response = await fetch(shape.url);
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const bytes = await response.arrayBuffer();
        impulse = await context.decodeAudioData(bytes);
    } catch (error) {
        console.warn(`[KaraokeReverb] 加载 ${mode} IR 失败，用合成 IR`, error);
    }
    if (!impulse) impulse = createReverbImpulse(context, shape.seconds, shape.decay);
    perContext.set(mode, impulse);
    return impulse;
};

/** 离线把人声过一遍同一档混响，返回立体声湿声 {left,right}（与输入等长）。关掉时返回 null。
 *  `wetScale` 是 preset 对湿声比例的缩放（1 = 该档默认）。 */
export const renderReverbWet = async (
    dry: Float32Array,
    sampleRate: number,
    mode: KaraokeReverb,
    wetScale = 1,
): Promise<{ left: Float32Array; right: Float32Array } | null> => {
    if (mode === 'off' || dry.length === 0) return null;
    const context = new OfflineAudioContext(2, dry.length, sampleRate);
    const buffer = context.createBuffer(1, dry.length, sampleRate);
    buffer.getChannelData(0).set(dry);
    const source = context.createBufferSource();
    source.buffer = buffer;
    const preDelay = context.createDelay(0.1);
    preDelay.delayTime.value = REVERB_PREDELAY_SEC;
    const convolver = context.createConvolver();
    convolver.buffer = await loadReverbImpulse(context, mode);
    const wet = context.createGain();
    wet.gain.value = reverbWet(mode) * Math.max(0, wetScale);
    source.connect(preDelay).connect(convolver).connect(wet).connect(context.destination);
    source.start();
    const rendered = await context.startRendering();
    return {
        left: rendered.getChannelData(0),
        right: rendered.getChannelData(1),
    };
};
