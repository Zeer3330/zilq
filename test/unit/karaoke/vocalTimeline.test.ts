import { describe, expect, it } from 'vitest';

import { buildVocalTrack, songSecOfFrame, voiceRangeOf, type VocalChunk } from '../../../src/karaoke/record/vocalTimeline';

// test/unit/karaoke/vocalTimeline.test.ts
// 按帧号录的人声怎么落到歌曲时间轴上：锚点换算、整体平移、往回跳的裁剪、重唱覆盖。

const SOURCE = 48000;
const RATE = 44100;

/** 一段全是同一个电平的假人声：方便看它被放到了哪儿。 */
const chunkAt = (from: number, seconds: number, value = 16384): VocalChunk => {
    const data = new Int16Array(Math.round(seconds * SOURCE));
    data.fill(value);
    return { from, data };
};

describe('songSecOfFrame', () => {
    it('counts from the newest anchor at or before the frame', () => {
        const anchors = [{ frame: 48000, songSec: 10 }, { frame: 96000, songSec: 30 }];
        expect(songSecOfFrame(anchors, 96000, SOURCE)).toBe(30);
        expect(songSecOfFrame(anchors, 120000, SOURCE)).toBe(30.5);
        expect(songSecOfFrame(anchors, 72000, SOURCE)).toBe(10.5);
    });

    it('returns null before the first anchor (nothing has played yet)', () => {
        expect(songSecOfFrame([{ frame: 48000, songSec: 10 }], 24000, SOURCE)).toBeNull();
        expect(songSecOfFrame([], 0, SOURCE)).toBeNull();
    });
});

describe('buildVocalTrack', () => {
    it('places a chunk at the song time its anchor gives', () => {
        const track = buildVocalTrack({
            chunks: [chunkAt(96000, 0.1)],
            anchors: [{ frame: 48000, songSec: 10 }],
            trims: [],
            durationSec: 15,
            sourceRate: SOURCE,
            rate: RATE,
            shiftSec: 0,
        });
        const at = Math.round(11 * RATE);
        expect(track[at]).toBeCloseTo(0.5, 3);
        expect(track[at - 8]).toBe(0);
    });

    it('moves the whole track back by the capture delay', () => {
        const track = buildVocalTrack({
            chunks: [chunkAt(96000, 0.015)],
            anchors: [{ frame: 48000, songSec: 10 }],
            trims: [],
            durationSec: 15,
            sourceRate: SOURCE,
            rate: RATE,
            shiftSec: -0.02,
        });
        const at = Math.round(10.98 * RATE);
        expect(track[at]).toBeCloseTo(0.5, 3);
        expect(track[Math.round(11 * RATE)]).toBe(0);
    });

    it('drops what was recorded after a jump back', () => {
        const track = buildVocalTrack({
            chunks: [chunkAt(0, 2)],
            anchors: [{ frame: 0, songSec: 0 }],
            trims: [{ atChunk: 1, cutSec: 1 }],
            durationSec: 3,
            sourceRate: SOURCE,
            rate: RATE,
            shiftSec: 0,
        });
        expect(track[Math.round(0.5 * RATE)]).toBeCloseTo(0.5, 3);
        expect(track[Math.round(1.5 * RATE)]).toBe(0);
    });

    it('lets the newer take win where two passes cover the same second', () => {
        const track = buildVocalTrack({
            chunks: [chunkAt(0, 2, 16384), chunkAt(96000, 1, -16384)],
            anchors: [{ frame: 0, songSec: 0 }, { frame: 96000, songSec: 1 }],
            trims: [],
            durationSec: 3,
            sourceRate: SOURCE,
            rate: RATE,
            shiftSec: 0,
        });
        expect(track[Math.round(0.5 * RATE)]).toBeCloseTo(0.5, 3);
        expect(track[Math.round(1.5 * RATE)]).toBeCloseTo(-0.5, 3);
    });

    it('stays silent without an anchor instead of guessing a position', () => {
        const track = buildVocalTrack({
            chunks: [chunkAt(0, 1)],
            anchors: [],
            trims: [],
            durationSec: 2,
            sourceRate: SOURCE,
            rate: RATE,
            shiftSec: 0,
        });
        expect(track.every(sample => sample === 0)).toBe(true);
    });
});

describe('voiceRangeOf', () => {
    const track = (seconds: number, voices: Array<[number, number]>): Float32Array => {
        const data = new Float32Array(Math.round(seconds * RATE));
        voices.forEach(([from, to]) => data.fill(0.4, Math.round(from * RATE), Math.round(to * RATE)));
        return data;
    };

    it('reports the first and last voiced moment without adding margins', () => {
        const range = voiceRangeOf(track(60, [[10, 12], [30, 32]]), RATE);
        expect(range?.start).toBeCloseTo(10, 3);
        expect(range?.end).toBeCloseTo(32, 3);
    });

    it('does not treat a quiet noise floor as singing', () => {
        const hiss = new Float32Array(3 * RATE).fill(0.001);
        expect(voiceRangeOf(hiss, RATE)).toBeNull();
    });

    it('returns null for a silent track', () => {
        expect(voiceRangeOf(new Float32Array(1000), RATE)).toBeNull();
    });
});

describe('buildVocalTrack same-rate path', () => {
    it('copies sample-for-sample (bit-exact) when source and export rates match', () => {
        // 48k 采集、48k 导出（P1-1 统一率后是常态）：输出应逐样本等于 Int16/32768，不插值。
        const data = new Int16Array([0, 16384, -16384, 8192]);
        const track = buildVocalTrack({
            chunks: [{ from: 0, data }],
            anchors: [{ frame: 0, songSec: 0 }],
            trims: [],
            durationSec: 4 / 48000,
            sourceRate: 48000,
            rate: 48000,
            shiftSec: 0,
        });
        expect(Array.from(track)).toEqual(Array.from(data, sample => sample / 32768));
    });
});
