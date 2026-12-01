import { VOCAL_CHAIN_PARAMS } from '../record/vocalChain';
import type { VocalPreset } from './presetTypes';

// src/karaoke/presets/retro.ts
// 复古：中频加厚、高频压暗、压缩更松（动态更大），像磁带时代的抒情歌；混响用录音棚的短尾巴。

export const retroPreset: VocalPreset = {
    id: 'retro',
    chain: {
        ...VOCAL_CHAIN_PARAMS,
        mud: { frequencyHz: 220, q: 0.8, gainDb: 2 },
        presence: { frequencyHz: 2400, q: 0.7, gainDb: 1.5 },
        compressor: { ...VOCAL_CHAIN_PARAMS.compressor, thresholdDb: -14, ratio: 2 },
        deesser: { ...VOCAL_CHAIN_PARAMS.deesser, thresholdDb: -20 },
        exciter: { ...VOCAL_CHAIN_PARAMS.exciter, splitHz: 3000, mix: 0.06 },
    },
    reverb: { mode: 'studio', wetScale: 1.3 },
};
