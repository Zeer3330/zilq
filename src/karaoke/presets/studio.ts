import { VOCAL_CHAIN_PARAMS } from '../record/vocalChain';
import type { VocalPreset } from './presetTypes';

// src/karaoke/presets/studio.ts
// 录音棚：P0-3 的现状参数原样作为默认档，听感不回归；混响用 studio IR 的默认湿声。

export const studioPreset: VocalPreset = {
    id: 'studio',
    chain: VOCAL_CHAIN_PARAMS,
    reverb: { mode: 'studio', wetScale: 1 },
};
