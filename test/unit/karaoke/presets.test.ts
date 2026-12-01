import { describe, expect, it } from 'vitest';

import { VOCAL_PRESETS, nextPresetId, presetOf } from '../../../src/karaoke/presets';
import { DEFAULT_VOCAL_PRESET, type VocalPresetId } from '../../../src/karaoke/presets/presetTypes';
import { VOCAL_CHAIN_PARAMS } from '../../../src/karaoke/record/vocalChain';

// test/unit/karaoke/presets.test.ts
// preset 的契约：默认档就是 P0-3 的参数快照；每档参数都完整、数值在链能接受的范围内；
// 未知 id 要退回默认档，不能让一个旧配置把链参数变成空。

const RANGES = {
    highpassHz: [20, 300],
    mudGainDb: [-12, 6],
    presenceGainDb: [-6, 12],
    deesserThresholdDb: [-40, 0],
    compressorThresholdDb: [-40, 0],
    compressorRatio: [1, 8],
    exciterMix: [0, 0.6],
    wetScale: [0.2, 3],
} as const;

describe('音效 preset', () => {
    it('默认档的链参数与 VOCAL_CHAIN_PARAMS 完全一致', () => {
        expect(presetOf(DEFAULT_VOCAL_PRESET).chain).toEqual(VOCAL_CHAIN_PARAMS);
    });

    it('五档齐全、id 唯一', () => {
        const ids = VOCAL_PRESETS.map(preset => preset.id);
        expect(new Set(ids).size).toBe(ids.length);
        expect(ids).toEqual(['studio', 'theater', 'stairwell', 'retro', 'electric']);
    });

    it('每档参数都在链能接受的范围内，混响档不是 off', () => {
        VOCAL_PRESETS.forEach((preset) => {
            expect(preset.chain.highpassHz).toBeGreaterThanOrEqual(RANGES.highpassHz[0]);
            expect(preset.chain.highpassHz).toBeLessThanOrEqual(RANGES.highpassHz[1]);
            expect(preset.chain.mud.gainDb).toBeGreaterThanOrEqual(RANGES.mudGainDb[0]);
            expect(preset.chain.mud.gainDb).toBeLessThanOrEqual(RANGES.mudGainDb[1]);
            expect(preset.chain.presence.gainDb).toBeGreaterThanOrEqual(RANGES.presenceGainDb[0]);
            expect(preset.chain.presence.gainDb).toBeLessThanOrEqual(RANGES.presenceGainDb[1]);
            expect(preset.chain.deesser.thresholdDb).toBeGreaterThanOrEqual(RANGES.deesserThresholdDb[0]);
            expect(preset.chain.deesser.thresholdDb).toBeLessThanOrEqual(RANGES.deesserThresholdDb[1]);
            expect(preset.chain.compressor.thresholdDb).toBeGreaterThanOrEqual(RANGES.compressorThresholdDb[0]);
            expect(preset.chain.compressor.thresholdDb).toBeLessThanOrEqual(RANGES.compressorThresholdDb[1]);
            expect(preset.chain.compressor.ratio).toBeGreaterThanOrEqual(RANGES.compressorRatio[0]);
            expect(preset.chain.compressor.ratio).toBeLessThanOrEqual(RANGES.compressorRatio[1]);
            expect(preset.chain.exciter.mix).toBeGreaterThanOrEqual(RANGES.exciterMix[0]);
            expect(preset.chain.exciter.mix).toBeLessThanOrEqual(RANGES.exciterMix[1]);
            expect(preset.reverb.wetScale).toBeGreaterThanOrEqual(RANGES.wetScale[0]);
            expect(preset.reverb.wetScale).toBeLessThanOrEqual(RANGES.wetScale[1]);
            expect(preset.reverb.mode === 'studio' || preset.reverb.mode === 'hall').toBe(true);
        });
    });

    it('未知 id 退回默认档', () => {
        expect(presetOf('nope').id).toBe(DEFAULT_VOCAL_PRESET);
        expect(presetOf(null).id).toBe(DEFAULT_VOCAL_PRESET);
    });

    it('循环切换会绕回第一档', () => {
        let id: VocalPresetId = 'studio';
        const seen: VocalPresetId[] = [];
        for (let i = 0; i < VOCAL_PRESETS.length; i += 1) {
            seen.push(id);
            id = nextPresetId(id);
        }
        expect(seen).toEqual(VOCAL_PRESETS.map(preset => preset.id));
        expect(id).toBe('studio');
    });
});
