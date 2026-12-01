import { describe, expect, it } from 'vitest';

import { backingGapsOf, renderCapturedBacking, renderPcmBacking, vocalRmsOf, type CapturedBackingChunk, type PcmBackingChunk } from '../../../src/services/stemMixer/mixBacking';

const chunk = (from: number, to: number, original: number, vocals: number): CapturedBackingChunk => {
    const channels = Array.from({ length: 8 }, () => new Int16Array(to - from));
    channels[0].fill(original);
    channels[1].fill(original);
    channels[6].fill(vocals);
    channels[7].fill(vocals);
    return { from, to, channels };
};

describe('K 歌导出伴奏补齐', () => {
    it('块内是原曲减人声，块外（跳转跳过的区间）不再空白', () => {
        const rendered = renderCapturedBacking([chunk(0, 4, 16383, 0)], 8);
        expect(rendered.left[0]).toBeCloseTo(1, 1);
        expect(rendered.right[3]).toBeCloseTo(1, 1);
        expect(rendered.left[5]).toBe(0);
    });

    it('人声段不会把伴奏里的原唱带回来', () => {
        const rendered = renderCapturedBacking([chunk(0, 4, 16383, 16383)], 4);
        expect(rendered.left[0]).toBeCloseTo(0, 3);
    });

    it('正常唱段不被整首伴奏覆盖，只补跳转跳过的空档', () => {
        const gaps = backingGapsOf([
            { start: 0, end: 2 },
            { start: 5, end: 7 },
        ], 10);
        expect(gaps).toEqual([[2, 5], [7, 10]]);
    });

    it('重叠的录音段只算一次，不重复补伴奏', () => {
        expect(backingGapsOf([
            { start: 0, end: 4 },
            { start: 2, end: 6 },
        ], 8)).toEqual([[6, 8]]);
    });

    it('worklet 回传的 PCM 按绝对采样位置拼，不留空洞', () => {
        const left = new Float32Array([0.1, 0.2]);
        const right = new Float32Array([0.3, 0.4]);
        const chunks: PcmBackingChunk[] = [{ from: 2, to: 4, left, right }];
        const rendered = renderPcmBacking(chunks, 6);
        expect(rendered.left[0]).toBe(0);
        expect(rendered.left[2]).toBeCloseTo(0.1);
        expect(rendered.right[3]).toBeCloseTo(0.4);
    });

    it('vocalRmsOf measures only voiced samples from channel 6/7', () => {
        const voiced = chunk(0, 4, 0, 16383);
        expect(vocalRmsOf([voiced])).toBeGreaterThan(0.9);
        expect(vocalRmsOf([chunk(0, 4, 16383, 0)])).toBe(0);
        expect(vocalRmsOf([])).toBe(0);
    });
});
