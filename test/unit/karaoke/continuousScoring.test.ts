import { describe, expect, it } from 'vitest';

// test/unit/karaoke/continuousScoring.test.ts
// 引导音高只来自原唱人声分轨：连续有声帧切成一段段台阶；正文歌词只作为允许出音的闸门，
// 开头署名/歌曲信息行不算，歌词尾音再长也按人声实际结束截断。评分按八度无关的分差。

import { buildPitchEnvelope, GUIDE_FPS, guideChars, guideForLine, noteAt } from '../../../src/karaoke/pitch';
import type { KaraokeGuidePitch } from '../../../src/karaoke/guidePitchRun';
import { inTuneRatioOf, scoreWindow, SCORE_WEIGHTS } from '../../../src/karaoke/scoring';
import type { Line } from '../../../src/types';

const lineOf = (start: number, count: number, span = 0.5): Line => {
    const words = Array.from({ length: count }, (_, i) => ({
        text: 'a',
        startTime: start + i * span,
        endTime: start + (i + 1) * span,
    }));
    return { words, startTime: start, endTime: start + count * span, fullText: 'a'.repeat(count) };
};

/** 按秒编一条人声轨：midiAt 返回 null 表示这一帧原唱没唱。 */
const guideOf = (seconds: number, midiAt: (timeSec: number) => number | null): KaraokeGuidePitch => {
    const frames = Math.ceil(seconds * GUIDE_FPS);
    const midi = new Float32Array(frames);
    const clarity = new Float32Array(frames);
    for (let frame = 0; frame < frames; frame += 1) {
        const value = midiAt(frame / GUIDE_FPS);
        if (value === null) continue;
        midi[frame] = value;
        clarity[frame] = 0.9;
    }
    return { midi, clarity };
};

describe('K 歌引导音高的来源', () => {
    it('没有原唱人声分轨、或没有歌词时整条带都是空的', () => {
        expect(buildPitchEnvelope(null, [lineOf(0, 2)])).toEqual([]);
        expect(buildPitchEnvelope(guideOf(2, () => 60))).toEqual([]);
        expect(guideForLine(lineOf(0, 2), null)).toEqual([null, null]);
    });

    it('开头的歌曲信息和署名行不作为出音闸门', () => {
        const info: Line = { words: [{ text: '作词', startTime: 0, endTime: 1 }], startTime: 0, endTime: 1, fullText: '作词：某人' };
        const info2: Line = { words: [{ text: '作曲', startTime: 0, endTime: 1 }], startTime: 0, endTime: 1, fullText: '作曲：某人' };
        const header: Line = { words: [{ text: '夜曲', startTime: 0, endTime: 1 }], startTime: 0, endTime: 1, fullText: '夜曲' };
        const guide = guideOf(3, () => 60);
        expect(buildPitchEnvelope(guide, [header, info, info2])).toEqual([]);
        expect(buildPitchEnvelope(guide, [header, info])).toEqual([]);
        expect(buildPitchEnvelope(guide, [header, info, info2, lineOf(1, 2)]).length).toBeGreaterThan(0);
    });

    it('低能量但高 clarity 的串轨噪声被能量门限挡掉', () => {
        const frames = Math.ceil(3 * GUIDE_FPS);
        const midi = new Float32Array(frames);
        const clarity = new Float32Array(frames);
        const energy = new Float32Array(frames);
        for (let frame = 0; frame < frames; frame += 1) {
            const t = frame / GUIDE_FPS;
            energy[frame] = 0.001;
            if (t < 1) {
                midi[frame] = 60; clarity[frame] = 0.9; energy[frame] = 0.2;
            } else if (t >= 1.2 && t < 1.6) {
                midi[frame] = 75; clarity[frame] = 0.9; energy[frame] = 0.002;
            }
        }
        const envelope = buildPitchEnvelope({ midi, clarity, energy }, [lineOf(0, 6, 0.5)]);
        expect(envelope).toHaveLength(1);
        expect(envelope[0].midi).toBeCloseTo(60, 1);
    });

    it('同一条线中间丢了短短一格就补上，仍是一条连续台阶', () => {
        const guide = guideOf(4, timeSec => (timeSec >= 1.2 && timeSec < 1.7 ? null : 60));
        const envelope = buildPitchEnvelope(guide, [lineOf(0, 8, 0.5)]);
        expect(envelope).toHaveLength(1);
        expect(envelope[0].start).toBeCloseTo(0);
        expect(envelope[0].end).toBeCloseTo(4);
        expect(noteAt(envelope, 1.4)).not.toBeNull();
    });

    it('长时间没有人声时不给歌词画音准（间奏/尾奏不再有一条假音）', () => {
        const guide = guideOf(8, timeSec => (timeSec < 1 ? 60 : null));
        const lines = [lineOf(0, 8, 0.5)];
        const chars = guideChars(lines, guide);
        expect(chars.slice(0, 2).every(char => char.source === 'voice')).toBe(true);
        expect(chars.slice(4).every(char => char.midi === null && char.source === 'none')).toBe(true);
        const envelope = buildPitchEnvelope(guide, lines);
        expect(envelope).toHaveLength(1);
        expect(envelope[0].end).toBeLessThan(1.1);
    });

    it('歌词尾音写得再长也按人声实际结束截断', () => {
        const guide = guideOf(4, timeSec => (timeSec < 1 ? 60 : null));
        const envelope = buildPitchEnvelope(guide, [lineOf(0, 1, 4)]);
        expect(envelope).toHaveLength(1);
        expect(envelope[0].end).toBeLessThan(1.1);
    });

    it('相邻只差一点的音高合并成一条线，真实跳进保留', () => {
        const guide = guideOf(4, timeSec => (timeSec < 1 ? 60.2 : timeSec < 2 ? 60.6 : 65));
        const envelope = buildPitchEnvelope(guide, [lineOf(0, 8, 0.5)]);
        const first = envelope.filter(note => note.start < 2);
        expect(first).toHaveLength(1);
        expect(first[0].end).toBeGreaterThan(1.9);
        expect(envelope.some(note => note.midi > 64)).toBe(true);
    });

    it('泛音尖刺不会在引导线上窜出尖峰', () => {
        const guide = guideOf(4, timeSec => (timeSec >= 1 && timeSec < 1.5 ? 70 : 60));
        const envelope = buildPitchEnvelope(guide, [lineOf(0, 8, 0.5)]);
        expect(envelope).toHaveLength(1);
        expect(envelope[0].midi).toBeCloseTo(60, 1);
    });

    it('十度大跳保留，不按歌词行折回八度', () => {
        const guide = guideOf(8, timeSec => (timeSec < 4 ? 55 : 65));
        expect(buildPitchEnvelope(guide, [lineOf(0, 16, 0.5)]).map(note => note.midi)).toEqual([55, 65]);
    });

    it('跨行的音符仍是一条按时间排序的带，行号只做标注', () => {
        const guide = guideOf(4, timeSec => (timeSec < 1 ? 60 : 64));
        const envelope = buildPitchEnvelope(guide, [lineOf(0, 2), lineOf(1, 2)]);
        expect(envelope.map(note => note.start)).toEqual([0, 1]);
        expect(noteAt(envelope, 1.2)?.line).toBe(1);
        expect(noteAt(envelope, 0.2)?.line).toBe(0);
    });

    it('歌词尾音之后的零星残帧不画成长音', () => {
        const guide = guideOf(3, timeSec => (
            timeSec < 1 ? 60 : (timeSec >= 1.2 && timeSec < 1.28 ? 70 : null)
        ));
        const envelope = buildPitchEnvelope(guide, [lineOf(0, 6, 0.5)]);
        expect(envelope).toHaveLength(1);
        expect(envelope[0].end).toBeLessThan(1.1);
    });

    it('前奏里远离全曲音域的短噪声簇不画', () => {
        const guide = guideOf(8, timeSec => (timeSec >= 1.2 && timeSec < 2.2 ? 75 : timeSec >= 4 ? 60 : null));
        const envelope = buildPitchEnvelope(guide, [lineOf(0, 16, 0.5)]);
        expect(envelope.every(note => note.start >= 4)).toBe(true);
        expect(envelope.some(note => Math.abs(note.midi - 60) < 1)).toBe(true);
    });

    it('偶数个邻居也能把离群音归位到主线', () => {
        // 前后各一条 55，中间三帧 75：偶数个邻居取中位数时要算平均，否则会被偏高的一帧带跑。
        const guide = guideOf(3, timeSec => (
            timeSec < 0.6 ? 55 : (timeSec >= 1 && timeSec < 1.12 ? 75 : timeSec >= 1.4 && timeSec < 2 ? 55 : null)
        ));
        const envelope = buildPitchEnvelope(guide, [lineOf(0, 6, 0.5)]);
        expect(envelope.some(note => note.midi > 70)).toBe(false);
    });
});

describe('滑动窗口评分', () => {
    it('静音时三项全 0，不会因为时间轴走过就算唱到了', () => {
        const notes = [{ start: 0, end: 1, midi: 64 }];
        expect(scoreWindow([], notes, 0, 1)).toEqual({
            pitch: 0, rhythm: 0, completeness: 0, breath: 0, technique: 0, score: 0, sung: 0, total: 1,
        });
    });

    it('窗口内音高越准分越高，滑动窗口能反映同一行里的变化', () => {
        const notes = [{ start: 0, end: 2, midi: 64 }];
        const onPitch = [
            { t: 0.1, midi: 64, clarity: 0.9 },
            { t: 0.6, midi: 64, clarity: 0.9 },
        ];
        const offPitch = [
            { t: 0.1, midi: 66, clarity: 0.9 },
            { t: 0.6, midi: 66, clarity: 0.9 },
        ];
        const good = scoreWindow(onPitch, notes, 0, 2);
        const bad = scoreWindow(offPitch, notes, 0, 2);
        expect(good.pitch).toBeGreaterThan(0.9);
        expect(bad.pitch).toBeLessThan(0.1);
        expect(good.score).toBeGreaterThan(bad.score);
    });

    it('相邻音符的容差窗口重叠时，唱准的音不该被拿去和上一条比', () => {
        // 两条音符相隔 0.5 s，各自 ±0.12 s 的窗口在换音处重叠；旧实现 find 永远返回第一条。
        const notes = [
            { start: 0, end: 0.45, midi: 60 },
            { start: 0.5, end: 0.95, midi: 62 },
        ];
        const points = [] as Array<{ t: number; midi: number; clarity: number; energy: number }>;
        for (let t = 0; t < 0.9; t += 0.02) {
            const note = t < 0.5 ? notes[0] : notes[1];
            points.push({ t: Number(t.toFixed(3)), midi: note.midi, clarity: 0.9, energy: 0.2 });
        }
        const scored = scoreWindow(points, notes, 0, 1);
        // 旧实现会把换音附近的采样拿去和上一条比，pitch 只有 0.65 左右。
        expect(scored.pitch).toBeGreaterThan(0.95);
        expect(scored.completeness).toBe(1);
    });

    it('每个音符的起拍都算节奏，连唱不会只算整行第一帧', () => {
        const notes = [
            { start: 0, end: 0.9, midi: 60 },
            { start: 2, end: 2.9, midi: 62 },
        ];
        const first = Array.from({ length: 45 }, (_, i) => ({
            t: Number((i * 0.02).toFixed(3)), midi: 60, clarity: 0.9, energy: 0.2,
        }));
        // 第二句晚 0.2 s 开口：旧的「只看 voiced run 的第一帧」会给出 0.33，逐音符判定给 0.75。
        const second = Array.from({ length: 40 }, (_, i) => ({
            t: Number((2.2 + i * 0.02).toFixed(3)), midi: 62, clarity: 0.9, energy: 0.2,
        }));
        const scored = scoreWindow([...first, ...second], notes, 0, 3);
        expect(scored.rhythm).toBeGreaterThan(0.8);
    });

    it('±20 音分以内的自然抖动仍算满分', () => {
        const notes = [{ start: 0, end: 1, midi: 64 }];
        const points = [
            { t: 0.1, midi: 64.2, clarity: 0.9 },
            { t: 0.6, midi: 63.8, clarity: 0.9 },
        ];
        expect(scoreWindow(points, notes, 0, 1).pitch).toBeCloseTo(1, 6);
    });

    it('音准分按落在容差带里的时间占比算，八成权重给音准', () => {
        const guide = [{ start: 0, end: 2, midi: 60 }];
        const notes = [{ start: 0, end: 2, midi: 60 }];
        // 10 帧里 8 帧在 ±50 音分内，2 帧偏了 2 个半音。
        const points = Array.from({ length: 10 }, (_, i) => ({
            t: i * 0.2 + 0.1,
            midi: i < 8 ? 60.3 : 62,
            clarity: 0.9,
        }));
        expect(inTuneRatioOf(points, guide, 0, 2).ratio).toBeCloseTo(0.8, 6);
        expect(SCORE_WEIGHTS.pitch).toBeCloseTo(0.8, 6);
        const scored = scoreWindow(points, notes, 0, 2, guide);
        expect(scored.pitch).toBeCloseTo(0.8, 6);
        expect(scored.score).toBeGreaterThan(60);
    });

    it('整句跑调也留下低分记录，不会变成「未唱」', () => {
        const guide = [{ start: 0, end: 1, midi: 60 }];
        const notes = [{ start: 0, end: 1, midi: 60 }];
        const points = Array.from({ length: 20 }, (_, i) => ({
            t: i * 0.05, midi: 64, clarity: 0.9,
        }));
        const scored = scoreWindow(points, notes, 0, 1, guide);
        expect(scored.sung).toBeGreaterThan(0);
        expect(scored.score).toBeGreaterThan(0);
        expect(scored.score).toBeLessThan(20);
    });

    it('低八度唱同一条旋律仍算准（男声唱女声的歌不该被判跑调）', () => {
        const notes = [{ start: 0, end: 2, midi: 64 }];
        const octaveDown = [
            { t: 0.1, midi: 52, clarity: 0.9 },
            { t: 0.6, midi: 52, clarity: 0.9 },
        ];
        expect(scoreWindow(octaveDown, notes, 0, 2).pitch).toBe(1);
    });
});
