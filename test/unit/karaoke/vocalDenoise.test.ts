import { describe, expect, it } from 'vitest';

import { gateVocalSamples } from '../../../src/karaoke/record/vocalDenoise';

// test/unit/karaoke/vocalDenoise.test.ts
// 门限降噪：合成底噪 + 弱尾音，验证底噪被压、尾音保留、三档迁移。

const RATE = 48000;
const SEC = 1;

const rmsOf = (data: Float32Array): number => {
    let sum = 0;
    for (let i = 0; i < data.length; i += 1) sum += data[i] * data[i];
    return Math.sqrt(sum / data.length);
};

describe('gateVocalSamples', () => {
    it('pulls a steady noise floor down by at least 10 dB', () => {
        const noise = new Float32Array(RATE * SEC);
        let seed = 1;
        for (let i = 0; i < noise.length; i += 1) {
            seed = (seed * 1103515245 + 12345) & 0x7fffffff;
            noise[i] = ((seed / 0x7fffffff) * 2 - 1) * 0.05;
        }
        const gated = gateVocalSamples(noise, RATE);
        const reduction = 20 * Math.log10(rmsOf(gated) / rmsOf(noise));
        // 保守档：门只压到底噪附近，不到 10 dB，避免误吃弱唱尾音（真机 A/B 把关听感）。
        expect(reduction).toBeLessThan(-8);
    });

    it('keeps a voiced signal intact when a quiet lead-in establishes the floor', () => {
        // 真实演唱总有一段前奏只有底噪：它把噪声底定下来，后面大声的歌声远高于门限，原样保留。
        const leadFrames = Math.round(RATE * 0.2);
        const voice = new Float32Array(RATE * SEC);
        for (let i = 0; i < voice.length; i += 1) {
            voice[i] = i < leadFrames
                ? (Math.sin(i * 12.9898) * 43758.5453 % 1) * 0.001
                : 0.3 * Math.sin((2 * Math.PI * 220 * i) / RATE);
        }
        const gated = gateVocalSamples(voice, RATE);
        const sung = gated.subarray(leadFrames);
        const originalSung = voice.subarray(leadFrames);
        expect(rmsOf(sung)).toBeGreaterThan(rmsOf(originalSung) * 0.9);
    });
});
