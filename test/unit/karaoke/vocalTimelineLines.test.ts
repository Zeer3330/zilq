import { describe, expect, it } from 'vitest';

import { buildVocalTrack, type VocalAnchor, type VocalChunk } from '../../../src/karaoke/record/vocalTimeline';

// test/unit/karaoke/vocalTimelineLines.test.ts
// 逐句偏移：P2-1 的自动对齐把每行的残差交给拼装，块按所在行再挪一次。

const RATE = 48000;

/** 一块 100 ms 的常量 PCM，起点在第 `from` 帧。 */
const chunkAt = (from: number, value = 0.5): VocalChunk => {
    const data = new Int16Array(Math.round(0.1 * RATE));
    data.fill(Math.round(value * 32767));
    return { from, data };
};

const anchors: VocalAnchor[] = [{ frame: 0, songSec: 0 }];

describe('按句附加的对齐偏移', () => {
    it('没有偏移表时与旧路径逐样本相同', () => {
        const request = {
            chunks: [chunkAt(RATE)],
            anchors,
            trims: [],
            durationSec: 1,
            sourceRate: RATE,
            rate: RATE,
            shiftSec: 0,
        };
        const plain = buildVocalTrack(request);
        const empty = buildVocalTrack({ ...request, lineOffsets: [] });
        expect(Array.from(empty)).toEqual(Array.from(plain));
    });

    it('第二行晚 100 ms：那一块的落点后移 100 ms，第一行不动', () => {
        const chunks = [chunkAt(Math.round(0.2 * RATE)), chunkAt(Math.round(0.6 * RATE))];
        const track = buildVocalTrack({
            chunks,
            anchors,
            trims: [],
            durationSec: 1,
            sourceRate: RATE,
            rate: RATE,
            shiftSec: 0,
            lineOffsets: [{ fromSec: 0.5, toSec: 0.9, shiftSec: 0.1 }],
        });
        const at = (sec: number) => track[Math.round(sec * RATE)];
        expect(at(0.25)).toBeGreaterThan(0.4);
        // 0.6 这一块原本从 0.6 开始；偏 0.1 s 后从 0.7 开始。
        expect(at(0.65)).toBe(0);
        expect(at(0.75)).toBeGreaterThan(0.4);
    });
});
