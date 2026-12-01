import type { VocalChainParams } from '../record/vocalChain';
import type { KaraokeReverb } from '../karaokeTake';

// src/karaoke/presets/presetTypes.ts
// 音效 preset 的契约：一条 preset = 人声链参数 + 混响档与湿声比例。
// 耳返与成品读同一个 preset 对象，A/B 才对得上；preset 是数据文件，改参数不动架构。

export type VocalPresetId = 'studio' | 'theater' | 'stairwell' | 'retro' | 'electric';

export type VocalPreset = {
    id: VocalPresetId;
    /** 人声链（EQ / 去齿音 / 压缩 / 激励 / 限幅）参数。 */
    chain: VocalChainParams;
    /** 混响：档位来自 reverb.ts 的资产，`wetScale` 相对该档的默认湿声比例。 */
    reverb: { mode: Exclude<KaraokeReverb, 'off'>; wetScale: number };
};

/** 默认档：听感与 P0-3 的固定参数一致（回归基线）。 */
export const DEFAULT_VOCAL_PRESET: VocalPresetId = 'studio';
