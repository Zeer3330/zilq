import { VOCAL_CHAIN_PARAMS } from '../record/vocalChain';
import type { VocalPreset } from './presetTypes';

// src/karaoke/presets/electric.ts
// 电音：激励器推得最狠、高频更亮，压缩更紧，混响只留一点点——适合快歌与说唱。

export const electricPreset: VocalPreset = {
    id: 'electric',
    chain: {
        ...VOCAL_CHAIN_PARAMS,
        presence: { frequencyHz: 3600, q: 1.2, gainDb: 4 },
        compressor: { ...VOCAL_CHAIN_PARAMS.compressor, thresholdDb: -24, ratio: 4 },
        deesser: { ...VOCAL_CHAIN_PARAMS.deesser, thresholdDb: -26, ratio: 5 },
        exciter: { ...VOCAL_CHAIN_PARAMS.exciter, splitHz: 3600, mix: 0.24, drive: 3.5 },
    },
    reverb: { mode: 'studio', wetScale: 0.7 },
};
