import { Rnnoise } from '@shiguredo/rnnoise-wasm';

// src/karaoke/record/vocalDenoise.ts
// 成品人声的离线降噪：先用工频陷波去掉电流嗡嗡，再用 RNNoise 去环境噪声。
// RNNoise 只吃 48 kHz、一次 480 样本。它内部假定输入是 16-bit PCM 量级的浮点，
// 直接传 [-1, 1] 会被判成静音（VAD=0）并整帧压成 0，所以进出都要做幅值换算。
// 另外它有状态预热：第 0 帧输出 0，约 3 帧后收敛，整段连续处理时开头几十毫秒会淡入。

const DENOISE_SAMPLE_RATE = 48000;
const PCM_SCALE = 32768;

let loading: Promise<Rnnoise> | null = null;
const loadRnnoise = (): Promise<Rnnoise> => {
    loading ??= Rnnoise.load().catch((error: unknown) => {
        loading = null;
        throw error;
    });
    return loading;
};

/** 50 Hz 工频及其二次、三次谐波；高通顺手去掉触电感的低频隆隆。 */
const removeMainsHum = async (buffer: AudioBuffer): Promise<AudioBuffer> => {
    const length = Math.ceil(buffer.duration * DENOISE_SAMPLE_RATE);
    const context = new OfflineAudioContext(1, length, DENOISE_SAMPLE_RATE);
    const source = context.createBufferSource();
    source.buffer = buffer;

    const highpass = context.createBiquadFilter();
    highpass.type = 'highpass';
    highpass.frequency.value = 75;

    let tail: AudioNode = highpass;
    ([50, 100, 150] as const).forEach((frequency, index) => {
        const notch = context.createBiquadFilter();
        notch.type = 'peaking';
        notch.frequency.value = frequency;
        notch.Q.value = 24;
        notch.gain.value = index === 0 ? -30 : index === 1 ? -24 : -16;
        tail.connect(notch);
        tail = notch;
    });
    source.connect(highpass);
    tail.connect(context.destination);
    source.start();
    return context.startRendering();
};

/** 降噪后的成品回到原来的采样率和声道数，混音那边不用关心降噪细节。 */
const renderBack = async (denoised: Float32Array, original: AudioBuffer): Promise<AudioBuffer> => {
    const mono = new AudioBuffer({
        length: denoised.length,
        numberOfChannels: 1,
        sampleRate: DENOISE_SAMPLE_RATE,
    });
    mono.getChannelData(0).set(denoised);
    const context = new OfflineAudioContext(
        original.numberOfChannels,
        Math.ceil(original.duration * original.sampleRate),
        original.sampleRate,
    );
    const source = context.createBufferSource();
    source.buffer = mono;
    source.connect(context.destination);
    source.start();
    return context.startRendering();
};

/**
 * 向下扩展器门限降噪：噪声底取最静 10% 帧的 RMS 分位，门限 = 底 + 6 dB，
 * 低于门限按 −12 dB/oct 平滑衰减（attack 5 ms / release 120 ms），弱唱尾音保留。
 * 工频陷波三档都过（由调用方先跑 removeMainsHum equivalent，这里只做门）。
 * 纯数组运算，node 可测。
 */
export const gateVocalSamples = (
    input: Float32Array,
    sampleRate: number,
): Float32Array => {
    const frameSize = Math.max(64, Math.round(sampleRate * 0.01)); // 10 ms 帧
    const frameCount = Math.max(1, Math.ceil(input.length / frameSize));
    const frameRms = new Float32Array(frameCount);
    for (let f = 0; f < frameCount; f += 1) {
        const start = f * frameSize;
        const end = Math.min(input.length, start + frameSize);
        let sum = 0;
        for (let i = start; i < end; i += 1) sum += input[i] * input[i];
        frameRms[f] = end > start ? Math.sqrt(sum / (end - start)) : 0;
    }
    // 底噪 = 最静 10%（至少一帧）的 RMS 均值。
    const sorted = Array.from(frameRms).sort((a, b) => a - b);
    const quietCount = Math.max(1, Math.round(sorted.length * 0.1));
    const floor = sorted.slice(0, quietCount).reduce((sum, value) => sum + value, 0) / quietCount;
    const threshold = floor * Math.pow(10, 8 / 20);

    const output = new Float32Array(input.length);
    // 一阶平滑系数 1 - exp(-dt/tau)：attack 5 ms 开门快，release 120 ms 关门慢（保尾音）。
    const attack = 1 - Math.exp(-frameSize / (sampleRate * 0.005));
    const release = 1 - Math.exp(-frameSize / (sampleRate * 0.12));
    let gain = 1;
    for (let f = 0; f < frameCount; f += 1) {
        const rms = frameRms[f];
        // −12 dB/oct 扩展：低于门限时增益 = (rms/门限)²，底噪被压约 12 dB；
        // 弱唱只要高于门限就原样保留，门限只压到底噪附近，不吃尾音。
        const target = rms >= threshold ? 1 : Math.max(0.05, Math.pow(rms / threshold, 2));
        // 目标上升（开门/恢复人声）用快 attack；目标下降（关门/压噪声）用慢 release。
        gain += (target - gain) * (target > gain ? attack : release);
        const start = f * frameSize;
        const end = Math.min(input.length, start + frameSize);
        for (let i = start; i < end; i += 1) output[i] = input[i] * gain;
    }
    return output;
};

export const denoiseVocal = async (buffer: AudioBuffer): Promise<AudioBuffer> => {
    if (buffer.length === 0) return buffer;
    const filtered = await removeMainsHum(buffer);
    const rnnoise = await loadRnnoise();
    const state = rnnoise.createDenoiseState();
    const frameSize = rnnoise.frameSize;
    const input = filtered.getChannelData(0);
    const output = new Float32Array(input.length);
    const frame = new Float32Array(frameSize);

    try {
        let offset = 0;
        for (; offset + frameSize <= input.length; offset += frameSize) {
            for (let i = 0; i < frameSize; i += 1) frame[i] = input[offset + i] * PCM_SCALE;
            state.processFrame(frame);
            for (let i = 0; i < frameSize; i += 1) output[offset + i] = frame[i] / PCM_SCALE;
        }
        // 尾部不足一帧的样本原样留下，不能被 output 初始化的 0 吃掉。
        for (; offset < input.length; offset += 1) output[offset] = input[offset];
    } finally {
        state.destroy();
    }
    return renderBack(output, buffer);
};

export type VocalDenoiseMode = 'off' | 'gate' | 'rnnoise';

/**
 * 按档位处理成品人声：三档都过工频陷波；gate 走向下扩展器（保弱唱尾音），
 * rnnoise 走语音模型（噪杂环境），off 原样返回。工厂/结算页按这个入口调用。
 */
/** RNNoise 没有「强度」参数：业内（OBS 的 Noise Suppression、DeepFilterNet 的后处理）都是
 *  用干湿比做档位，这里照此实现 —— strength=1 全湿（高），0.6 保留四成原始（中），门限档忽略它。 */
export const denoiseVocalMode = async (
    buffer: AudioBuffer,
    mode: VocalDenoiseMode,
    strength = 1,
): Promise<AudioBuffer> => {
    if (mode === 'off' || buffer.length === 0) return buffer;
    const filtered = await removeMainsHum(buffer);
    if (mode === 'gate') {
        const gated = gateVocalSamples(filtered.getChannelData(0), filtered.sampleRate);
        const mono = new AudioBuffer({ numberOfChannels: 1, length: gated.length, sampleRate: filtered.sampleRate });
        mono.getChannelData(0).set(gated);
        return renderBack(mono.getChannelData(0), buffer);
    }
    // rnnoise：复用原来的整段处理链（工频陷波 + 模型 + 还原率）。
    const rnnoise = await loadRnnoise();
    const state = rnnoise.createDenoiseState();
    const frameSize = rnnoise.frameSize;
    const input = filtered.getChannelData(0);
    const output = new Float32Array(input.length);
    const frame = new Float32Array(frameSize);
    try {
        let offset = 0;
        for (; offset + frameSize <= input.length; offset += frameSize) {
            for (let i = 0; i < frameSize; i += 1) frame[i] = input[offset + i] * PCM_SCALE;
            state.processFrame(frame);
            for (let i = 0; i < frameSize; i += 1) output[offset + i] = frame[i] / PCM_SCALE;
        }
        for (; offset < input.length; offset += 1) output[offset] = input[offset];
    } finally {
        state.destroy();
    }
    const wet = Math.max(0, Math.min(1, strength));
    if (wet >= 0.999) return renderBack(output, buffer);
    // 干湿混合：全湿会吃掉辅音尾巴，留一点原始信号听感更自然。
    const mixed = new Float32Array(output.length);
    for (let i = 0; i < output.length; i += 1) mixed[i] = input[i] * (1 - wet) + output[i] * wet;
    return renderBack(mixed, buffer);
};
