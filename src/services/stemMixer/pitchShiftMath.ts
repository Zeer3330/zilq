// src/services/stemMixer/pitchShiftMath.ts
// 升降调的纯数学，给单测用。worklet 不能 import（单独打包给 audioWorklet.addModule），
// 同一套公式在 stemMixer.worklet.ts 里内联；这个文件保证公式可验证。
// 移调器是双粒状延迟线：post-mix 写进环形缓冲，两颗粒各按 ratio 读、相距半窗，Hann 包络交叉淡化。

/** 半音 → 频率比。 */
export const pitchRatioOf = (semitones: number): number => Math.pow(2, semitones / 12);

/**
 * 两颗粒的 Hann 包络：相距半窗（age2 = age1 + W/2）时 w1=sin(πa/W)、w2=cos(πa/W)，
 * 平方和恒为 1（等功率）。颗粒在 age=0 时权重 0，重启无台阶。
 */
export const grainEnvelope = (age: number, window: number): { w1: number; w2: number } => {
    const t = window > 0 ? age / window : 0;
    // 第二颗粒的 age 比第一颗多半窗、满窗回绕，其 Hann 权重是 |cos(πt)|；平方和恒为 1。
    return { w1: Math.sin(Math.PI * t), w2: Math.abs(Math.cos(Math.PI * t)) };
};

/** 颗粒的 age 每帧前进 ratio，满一窗回绕；返回新 age 和是否重启。 */
export const advanceGrain = (age: number, ratio: number, window: number): { age: number; wrapped: boolean } => {
    const next = age + ratio;
    return next >= window ? { age: next - window, wrapped: true } : { age: next, wrapped: false };
};

/** 两颗粒合成：等功率交叉淡化。 */
export const combineGrains = (
    tap1: number, tap2: number, env: { w1: number; w2: number },
): number => tap1 * env.w1 + tap2 * env.w2;
