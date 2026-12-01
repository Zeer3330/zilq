// src/components/selfcheck/gpuHint.ts
// 什么时候值得提醒「你在用核显跑分轨」。只在 Windows 的双显卡机器上有意义：Chromium 默认的
// high-performance 开关会把 DXGI 的偏好改成独显，但用户在 Windows「图形设置」里单独指定过
// 显卡时，系统设置优先，界面上仍显示「高性能」也照样拿到核显。

/** 设置一次即可：无论用户点「去设置」还是「知道了」，都不再打扰。 */
export const GPU_HINT_OFFERED_KEY = 'folia_gpu_hint_offered';

/**
 * 活跃适配器看起来是核显。名字由 DXGI 给，各代写法不同（Intel UHD/Iris/HD、AMD 的 Radeon
 * Graphics / Vega）；独显的名字不会出现这些组合。宁可漏报也不要在独显机器上误报。
 */
export const isIntegratedGpu = (name: string | null | undefined): boolean => {
    if (!name) return false;
    return /Intel.*(UHD|Iris|HD Graphics)|AMD Radeon (Graphics|Vega)|Radeon\(TM\) Graphics|Vega \d+ Graphics/i.test(name);
};

type GpuState = {
    activeGpu?: string | null;
    adapters?: number;
    applied?: 'auto' | 'high-performance' | 'low-power';
    source?: 'setting' | 'command-line';
} | null | undefined;

/** 只有「有独显可选却正在用核显」才提醒；用户自己选了省电就不纠正。 */
export const shouldOfferGpuHint = (state: GpuState): boolean => {
    if (!state?.activeGpu || !isIntegratedGpu(state.activeGpu)) return false;
    if ((state.adapters ?? 0) < 2) return false;
    return !(state.applied === 'low-power' && state.source === 'setting');
};
