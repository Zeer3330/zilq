// src/karaoke/record/loudness.ts
// 成品总线响度测量（ITU-R BS.1770 K 加权 + 400 ms 块 + 绝对/相对门限）。纯数组运算，node 可测。
// 目标 −14 LUFS（见 karaoke-implementation-plan P0-4），gainToTarget 给 mixStems 用。

export type StereoPcm = { left: Float32Array; right: Float32Array };

type Biquad = { b0: number; b1: number; b2: number; a1: number; a2: number };

/** BS.1770 K 加权：高频架（+4 dB @ ~1.68 kHz）+ 高通（38 Hz）。系数由 RBJ 公式按采样率生成。 */
const kWeightCoefficients = (rate: number): [Biquad, Biquad] => {
    // 高频架：A = 10^(gain/40)，S = 1。
    const shelfFreq = 1681.974450955533;
    const shelfGainDb = 3.999843853973347;
    const A = Math.pow(10, shelfGainDb / 40);
    const shelfW = (2 * Math.PI * shelfFreq) / rate;
    const shelfCos = Math.cos(shelfW);
    const shelfAlpha = (Math.sin(shelfW) / 2) * Math.sqrt((A + 1 / A) * 1 + 2);
    const shelfA0 = (A + 1) - (A - 1) * shelfCos + 2 * Math.sqrt(A) * shelfAlpha;
    const shelf: Biquad = {
        b0: (A * ((A + 1) + (A - 1) * shelfCos + 2 * Math.sqrt(A) * shelfAlpha)) / shelfA0,
        b1: (-2 * A * ((A - 1) + (A + 1) * shelfCos)) / shelfA0,
        b2: (A * ((A + 1) + (A - 1) * shelfCos - 2 * Math.sqrt(A) * shelfAlpha)) / shelfA0,
        a1: (2 * ((A - 1) - (A + 1) * shelfCos)) / shelfA0,
        a2: ((A + 1) - (A - 1) * shelfCos - 2 * Math.sqrt(A) * shelfAlpha) / shelfA0,
    };
    // 高通：Q = 0.5。
    const hpFreq = 38.13547087602444;
    const hpQ = 0.5003270373238773;
    const hpW = (2 * Math.PI * hpFreq) / rate;
    const hpCos = Math.cos(hpW);
    const hpAlpha = Math.sin(hpW) / (2 * hpQ);
    const hpA0 = 1 + hpAlpha;
    const highpass: Biquad = {
        b0: ((1 + hpCos) / 2) / hpA0,
        b1: (-(1 + hpCos)) / hpA0,
        b2: ((1 + hpCos) / 2) / hpA0,
        a1: (-2 * hpCos) / hpA0,
        a2: (1 - hpAlpha) / hpA0,
    };
    return [shelf, highpass];
};

const applyBiquad = (input: Float32Array, coeff: Biquad, output: Float32Array): void => {
    let x1 = 0;
    let x2 = 0;
    let y1 = 0;
    let y2 = 0;
    for (let i = 0; i < input.length; i += 1) {
        const x0 = input[i];
        const y0 = coeff.b0 * x0 + coeff.b1 * x1 + coeff.b2 * x2 - coeff.a1 * y1 - coeff.a2 * y2;
        output[i] = y0;
        x2 = x1; x1 = x0;
        y2 = y1; y1 = y0;
    }
};

const ABSOLUTE_GATE_LUFS = -70;
const RELATIVE_GATE_LU = -10;

/**
 * 测一段立体声的积分响度（LUFS）。静音返回 −Infinity。
 * 块长 400 ms、块间不重叠；绝对门限滤掉底噪，相对门限只看比主电平高的一段。
 */
export const measureLufs = (stereo: StereoPcm, rate: number): number => {
    if (!Number.isFinite(rate) || rate <= 0) return -Infinity;
    const length = Math.min(stereo.left.length, stereo.right.length);
    if (length === 0) return -Infinity;
    const [shelf, highpass] = kWeightCoefficients(rate);
    const weightedL = new Float32Array(length);
    const weightedR = new Float32Array(length);
    const tmpL = new Float32Array(length);
    const tmpR = new Float32Array(length);
    applyBiquad(stereo.left, shelf, tmpL);
    applyBiquad(stereo.right, shelf, tmpR);
    applyBiquad(tmpL, highpass, weightedL);
    applyBiquad(tmpR, highpass, weightedR);

    const blockFrames = Math.round(rate * 0.4);
    const energy: number[] = [];
    for (let start = 0; start < length; start += blockFrames) {
        const end = Math.min(length, start + blockFrames);
        let sum = 0;
        for (let i = start; i < end; i += 1) {
            sum += weightedL[i] * weightedL[i] + weightedR[i] * weightedR[i];
        }
        if (sum > 0) energy.push(sum / (end - start));
    }
    if (energy.length === 0) return -Infinity;

    const toLufs = (meanSquare: number): number => -0.691 + 10 * Math.log10(meanSquare);
    const absoluteEnergy = energy.filter(block => toLufs(block) >= ABSOLUTE_GATE_LUFS);
    if (absoluteEnergy.length === 0) return -Infinity;
    const ungatedLufs = toLufs(
        absoluteEnergy.reduce((sum, value) => sum + value, 0) / absoluteEnergy.length,
    );
    const relativeEnergy = absoluteEnergy.filter(block => toLufs(block) >= ungatedLufs + RELATIVE_GATE_LU);
    if (relativeEnergy.length === 0) return -Infinity;
    return toLufs(relativeEnergy.reduce((sum, value) => sum + value, 0) / relativeEnergy.length);
};

/** 达到目标响度要乘的线性增益。静音（−Infinity）不抬增益，避免把底噪拉爆。 */
export const gainToTarget = (currentLufs: number, targetLufs: number): number => {
    if (!Number.isFinite(currentLufs) || !Number.isFinite(targetLufs)) return 1;
    return Math.pow(10, (targetLufs - currentLufs) / 20);
};
