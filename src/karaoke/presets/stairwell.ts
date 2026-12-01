import { VOCAL_CHAIN_PARAMS } from '../record/vocalChain';
import type { VocalPreset } from './presetTypes';

// src/karaoke/presets/stairwell.ts
// 楼梯间：大厅 IR 的湿声几乎拉满，人声链少压一点（留出空间让混响铺），激励收一点免得糊。

export const stairwellPreset: VocalPreset = {
    id: 'stairwell',
    chain: {
        ...VOCAL_CHAIN_PARAMS,
        mud: { frequencyHz: 300, q: 1, gainDb: -2 },
        compressor: { ...VOCAL_CHAIN_PARAMS.compressor, thresholdDb: -16, ratio: 2.5 },
        exciter: { ...VOCAL_CHAIN_PARAMS.exciter, mix: 0.08 },
    },
    reverb: { mode: 'hall', wetScale: 1.9 },
};
