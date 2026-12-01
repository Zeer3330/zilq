import { describe, expect, it } from 'vitest';

import {
    createReverbImpulse,
    preDelayFrames,
    REVERB_PREDELAY_SEC,
    reverbWet,
} from '../../../src/karaoke/reverb';

// test/unit/karaoke/reverb.test.ts
// 混响的纯部分：湿声比例、预延迟帧数、保底 IR 的宽度与早期反射。真实 IR 加载与听感走真机。

describe('reverbWet', () => {
    it('is zero when off and hall is wetter than studio', () => {
        expect(reverbWet('off')).toBe(0);
        expect(reverbWet('hall')).toBeGreaterThan(reverbWet('studio'));
    });
});

describe('preDelayFrames', () => {
    it('converts the shared 18 ms to frames at each rate', () => {
        expect(preDelayFrames(48000)).toBe(Math.round(REVERB_PREDELAY_SEC * 48000));
        expect(preDelayFrames(44100)).toBe(Math.round(REVERB_PREDELAY_SEC * 44100));
    });
});

describe('createReverbImpulse', () => {
    // 最小的 BaseAudioContext 替身：只需要 createBuffer 与 sampleRate。
    const context = (rate: number) => ({
        sampleRate: rate,
        createBuffer: (channels: number, length: number, sampleRate: number) => {
            const data = Array.from({ length: channels }, () => new Float32Array(length));
            return {
                numberOfChannels: channels,
                length,
                sampleRate,
                getChannelData: (index: number) => data[index],
            };
        },
    }) as unknown as BaseAudioContext;

    it('is stereo with independent channels (width, not in-head mono)', () => {
        const impulse = createReverbImpulse(context(48000), 0.8, 2.6);
        expect(impulse.numberOfChannels).toBe(2);
        const left = impulse.getChannelData(0);
        const right = impulse.getChannelData(1);
        expect(left.length).toBe(Math.round(0.8 * 48000));
        let different = 0;
        for (let i = 0; i < left.length; i += 1) {
            if (left[i] !== right[i]) different += 1;
        }
        expect(different).toBeGreaterThan(left.length / 2);
    });

    it('has discrete early-reflection taps above the diffuse tail', () => {
        const impulse = createReverbImpulse(context(48000), 0.8, 2.6);
        const data = impulse.getChannelData(0);
        // 早期反射抽头在 11–79 ms，峰值应明显高于紧邻的扩散尾。
        // 27 ms 那个抽头在左声道错开 -0.6 ms（造宽度），查它的实际位置。
        const tap = Math.round((0.027 - 0.0006) * 48000);
        expect(Math.abs(data[tap])).toBeGreaterThan(0.3);
        expect(Math.abs(data[tap + 200])).toBeLessThan(Math.abs(data[tap]));
    });
});
