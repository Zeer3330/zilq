import { VOCAL_CHAIN_PARAMS } from '../record/vocalChain';
import type { VocalPreset } from './presetTypes';

// src/karaoke/presets/theater.ts
// 剧院：更多中高频穿透、压缩更紧（弱唱也抬起来），大厅 IR 的湿声放大一点。

export const theaterPreset: VocalPreset = {
    id: 'theater',
    chain: {
        ...VOCAL_CHAIN_PARAMS,
        presence: { frequencyHz: 2800, q: 1.1, gainDb: 3.5 },
        compressor: { ...VOCAL_CHAIN_PARAMS.compressor, thresholdDb: -22, ratio: 3.5 },
        exciter: { ...VOCAL_CHAIN_PARAMS.exciter, mix: 0.16 },
    },
    reverb: { mode: 'hall', wetScale: 1.15 },
};
