import { describe, expect, it } from 'vitest';

// test/unit/karaoke/pitchRange.test.ts
// 音准板的纵轴与帧级八度修复：
// ① 纵轴必须跟着歌走（写死 58–70 时，G3 一带的歌整条落在画布外，看着就像「引导音全在底部」）；
// ② 孤立的跳八度帧要折回去，持续的真实八度变化要留着。

import { dropShortNoiseClusters, fillLocalGaps, GUIDE_FPS, pitchRangeOf, repairOctaveJumps, repairShortOutliers, shiftEnvelopeMidi, snapToLocalPitch, viterbiDecodeFrames, viterbiSmoothNotes, type GuideNote } from '../../../src/karaoke/pitch';

const track = (midiAt: (frame: number) => number | null, seconds = 4) => {
    const frames = Math.round(seconds * GUIDE_FPS);
    const midi = new Float32Array(frames);
    const clarity = new Float32Array(frames);
    for (let frame = 0; frame < frames; frame += 1) {
        const value = midiAt(frame);
        if (value === null) continue;
        midi[frame] = value;
        clarity[frame] = 0.9;
    }
    return { midi, clarity };
};

describe('音准板的纵轴', () => {
    it('低音区的歌也要画得出来：范围贴着实际音高，不再固定以 64 为中心', () => {
        const range = pitchRangeOf([50, 53, 55, 57]);
        expect(range.low).toBeLessThanOrEqual(50);
        expect(range.high).toBeGreaterThanOrEqual(57);
        expect(range.low).toBeLessThan(58);
    });

    it('音域很窄时也留出至少十二个半音的跨度，曲线不会贴成一条线', () => {
        const range = pitchRangeOf([55, 56, 55]);
        expect(range.high - range.low).toBeGreaterThanOrEqual(12);
    });

    it('没有音符时给一个安全的默认窗口', () => {
        expect(pitchRangeOf([])).toEqual({ low: 58, high: 70 });
    });
});

describe('帧级八度修复', () => {
    it('孤立跳八度的一帧折回前后中位数，其余帧不动', () => {
        const guide = track(frame => (frame === 60 ? 67 : 55));
        const fixed = repairOctaveJumps(guide.midi, guide.clarity, GUIDE_FPS);
        expect(fixed).toBe(1);
        expect(guide.midi[60]).toBe(55);
        expect(guide.midi[59]).toBe(55);
    });

    it('持续换到高八度（超过窗口的一半）要保留，不能被折回来', () => {
        // 前两秒 55，后两秒 67：中位数会跟着走，所以后半段仍是 67。
        const guide = track(frame => (frame / GUIDE_FPS < 2 ? 55 : 67));
        const fixed = repairOctaveJumps(guide.midi, guide.clarity, GUIDE_FPS);
        expect(fixed).toBe(0);
        expect(guide.midi[guide.midi.length - 1]).toBe(67);
    });

    it('五度、六度这类真实跳进不碰', () => {
        const guide = track(frame => (frame > 50 ? 62 : 55));
        const before = Array.from(guide.midi);
        const fixed = repairOctaveJumps(guide.midi, guide.clarity, GUIDE_FPS);
        expect(fixed).toBe(0);
        expect(Array.from(guide.midi)).toEqual(before);
    });

    it('没声的帧（clarity 为 0）不参与也不被改写', () => {
        const guide = track(() => null);
        guide.clarity.fill(0);
        expect(repairOctaveJumps(guide.midi, guide.clarity, GUIDE_FPS)).toBe(0);
        expect(Array.from(guide.midi)).toEqual(Array.from(new Float32Array(guide.midi.length)));
    });
});

describe('短离群音修复', () => {
    const note = (start: number, end: number, midi: number): GuideNote =>
        ({ start, end, midi, line: 0, source: 'voice' });

    it('前后音高一致时，中间一两截高八度的短线自动归位', () => {
        const notes = [
            note(0, 1, 55), note(1, 2, 55),
            note(2, 2.5, 68), note(2.5, 3, 68),
            note(3, 4, 55), note(4, 5, 55),
        ];
        const fixed = repairShortOutliers(notes);
        expect(fixed.every(item => Math.abs(item.midi - 55) < 1)).toBe(true);
    });

    it('持续的高八度换段保留，不按前后中位数折回去', () => {
        const notes = [note(0, 1, 55), note(1, 2, 55), note(2, 4, 67), note(4, 6, 67)];
        expect(repairShortOutliers(notes).map(item => item.midi)).toEqual([55, 67]);
    });

    it('真实的跳进后停在新的音高上也不动', () => {
        const notes = [note(0, 1, 55), note(1, 2, 55), note(2, 3, 62), note(3, 5, 62)];
        expect(repairShortOutliers(notes).map(item => item.midi)).toEqual([55, 62]);
    });

    it('句首孤零零的高点按唯一邻居归位', () => {
        const notes = [note(2, 2.3, 75), note(3, 5, 55)];
        expect(repairShortOutliers(notes).map(item => item.midi)).toEqual([55, 55]);
    });
});

describe('短噪声簇与局部补缺', () => {
    const note = (start: number, end: number, midi: number): GuideNote =>
        ({ start, end, midi, line: 0, source: 'voice' });

    it('一两个短音、附近也只有短音时整簇丢弃', () => {
        const notes = [note(0, 0.2, 60), note(0.3, 0.5, 63), note(4, 6, 55)];
        expect(dropShortNoiseClusters(notes).map(item => item.start)).toEqual([4]);
    });

    it('短音旁边有正常长度的音时保留', () => {
        const notes = [note(0, 0.2, 60), note(0.6, 3, 55)];
        expect(dropShortNoiseClusters(notes)).toHaveLength(2);
    });

    it('连贯的一条线中间丢了一格就补上', () => {
        const notes = [note(0, 1, 60), note(1.5, 2.5, 60.5)];
        const filled = fillLocalGaps(notes);
        expect(filled).toHaveLength(3);
        expect(filled[1].start).toBeCloseTo(1);
        expect(filled[1].end).toBeCloseTo(1.5);
        expect(filled[1].midi).toBeCloseTo(60.25, 1);
    });

    it('真实跳进中间的空档不补', () => {
        const notes = [note(0, 1, 55), note(1.5, 2.5, 65)];
        expect(fillLocalGaps(notes)).toHaveLength(2);
    });

    // 放宽后的边界：1 s 空档、2.5 半音的渐变算连贯，补；1.3 s 或 4 半音仍留空。
    it('放宽后 1 s 空档、2.5 半音也补上', () => {
        const notes = [note(0, 1, 60), note(2, 3, 62.5)];
        expect(fillLocalGaps(notes)).toHaveLength(3);
    });

    it('超过 1.2 s 的空档仍不补', () => {
        const notes = [note(0, 1, 60), note(2.3, 3.3, 60.5)];
        expect(fillLocalGaps(notes)).toHaveLength(2);
    });

    it('跨度超过 3 半音仍不补', () => {
        const notes = [note(0, 1, 60), note(1.5, 2.5, 64)];
        expect(fillLocalGaps(notes)).toHaveLength(2);
    });

    it('主线之外的孤立短点按局部主线归位', () => {
        const notes = [note(0, 1, 55), note(1.2, 1.4, 75), note(1.8, 3, 55)];
        expect(snapToLocalPitch(notes)[1].midi).toBeCloseTo(55, 1);
    });

    // 收严后的边界：以前 8 半音、0.45 s 才算离群，5 半音/0.6 s 的短点现在也归位。
    it('偏离 5 个半音的短点也归位', () => {
        const notes = [note(0, 1, 60), note(1.2, 1.5, 65), note(1.8, 3, 60)];
        expect(snapToLocalPitch(notes)[1].midi).toBeCloseTo(60, 1);
    });

    it('半秒级（0.55 s）的偏离也归位', () => {
        const notes = [note(0, 1, 60), note(1.2, 1.75, 66), note(1.9, 3, 60)];
        expect(snapToLocalPitch(notes)[1].midi).toBeCloseTo(60, 1);
    });

    it('超过 0.6 s 的持续音即使偏离也保留', () => {
        const notes = [note(0, 1, 60), note(1.2, 2.2, 58), note(2.4, 4, 60)];
        expect(snapToLocalPitch(notes).map(item => item.midi)).toEqual([60, 58, 60]);
    });

    it('持续的高音换段保留，不当成孤立点', () => {
        const notes = [note(0, 1, 55), note(1.2, 3, 67), note(3.5, 5, 55)];
        expect(snapToLocalPitch(notes).map(item => item.midi)).toEqual([55, 67, 55]);
    });

    it('Viterbi 的最大转移率把短尖刺拉回主线', () => {
        const notes = [note(0, 1, 55), note(1.2, 1.4, 75), note(1.8, 3, 55)];
        expect(viterbiSmoothNotes(notes)[1].midi).toBeCloseTo(55, 1);
    });

    it('Viterbi 保留持续的真实跳进', () => {
        const notes = [note(0, 1, 55), note(1.2, 3, 67), note(3.5, 5, 55)];
        expect(viterbiSmoothNotes(notes).map(item => item.midi)).toEqual([55, 67, 55]);
    });

    it('帧级 Viterbi 把孤立八度跳帧压回，持续换八度保留', () => {
        const guide = track(frame => (frame === 60 || frame >= 80 ? 67 : 55));
        const decoded = viterbiDecodeFrames(guide.midi, guide.clarity, GUIDE_FPS)!;
        expect(decoded[60]).toBe(55);
        expect(decoded[decoded.length - 1]).toBe(67);
    });
});

describe('shiftEnvelopeMidi', () => {
    const note: GuideNote = { start: 0, end: 1, midi: 60, line: 0, source: 'voice' };

    it('keeps the envelope identical at key 0', () => {
        expect(shiftEnvelopeMidi([note], 0)).toEqual([note]);
    });

    it('shifts every target midi by the semitone count', () => {
        const shifted = shiftEnvelopeMidi([note, { ...note, midi: 67 }], 3);
        expect(shifted.map(n => n.midi)).toEqual([63, 70]);
        expect(shifted[0].start).toBe(0);
    });
});
