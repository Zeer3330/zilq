import { create } from 'zustand';

import type { EqPresetId } from './finish/eqPresets';
import { clampDelayMs } from './monitor/monitorDevices';
import type { VocalPresetId } from './presets/presetTypes';
import type { LineOffset } from './record/autoAlign';
import type { VocalDenoiseMode } from './record/vocalDenoise';

// src/karaoke/karaokeTake.ts
// 一次 K 歌的录音时间轴与面板设置。时间轴用「绝对秒区间」而不是片段顺序：
// 往前跳 = 把播放头之后的人声截断丢弃（新录音覆盖旧录音）；往后跳 = 保留旧录音，中间留空，
// 结算混音时那段只有伴奏。伴奏区间不因人声跳转而删 —— 同一首歌同一时间戳的伴奏是确定的。

export type TimeRange = [number, number];

export type KaraokeSegmentResult = {
    index: number;
    score: number;
    pitch: number;
    rhythm: number;
    completeness: number;
    /** P2-7：气息（长音能量平稳度）与技巧（颤音 + 动态）。旧 take 没有这两项，读不到按 0 处理。 */
    breath?: number;
    technique?: number;
    words: number;
};

export type KaraokeReverb = 'off' | 'studio' | 'hall';

export type KaraokeTakeState = {
    durationSec: number;
    recording: boolean;
    vocalRanges: TimeRange[];
    backingRanges: TimeRange[];
    segments: KaraokeSegmentResult[];
    combo: number;
    bestCombo: number;
    guideOn: boolean;
    monitorOn: boolean;
    /** 成品人声降噪档位；默认 off（不再首次监听自动开），结算页可切换。 */
    denoiseMode: VocalDenoiseMode;
    delayMs: number;
    key: number;
    reverb: KaraokeReverb;
    /** 自动对齐给出的逐句偏移。会话态，不落盘；手动改延迟时清空（以手动为准）。 */
    alignOffsets: LineOffset[];
    /** 音效 preset（会话态）；偏好存在 karaokeSettingsStore 的 `folia_karaoke_preset`。 */
    presetId: VocalPresetId;
    /** 智能伴唱：跑调时原唱渐入。会话态；偏好存在 `folia_karaoke_smart_guide`。 */
    smartGuideOn: boolean;
    beginTake: (durationSec: number) => void;
    stopRecording: () => void;
    /** 片段重唱后的那句：按 index 覆盖已有成绩。 */
    retakeSegment: (result: KaraokeSegmentResult) => void;
    /** 人声在 cut 处截断；cut 之后的旧人声一律不要。 */
    trimVocalAt: (cut: number) => void;
    /** 播放中每帧推进两路覆盖范围。 */
    extend: (from: number, seconds: number) => void;
    finishSegment: (result: KaraokeSegmentResult) => void;
    setGuideOn: (on: boolean) => void;
    setMonitorOn: (on: boolean) => void;
    setDenoiseMode: (mode: VocalDenoiseMode) => void;
    /** RNNoise 的干湿比：0.6 中档（留四成原始）、1 高档（全湿） */
    denoiseStrength: number;
    setDenoiseStrength: (value: number) => void;
    /** 完成页人声均衡：8 组三段 EQ 预设 + 低沉↔明亮的偏移（0.5 为不偏移）。会话态。 */
    eqId: EqPresetId;
    setEqId: (id: EqPresetId) => void;
    toneTilt: number;
    setToneTilt: (value: number) => void;
    setDelayMs: (ms: number) => void;
    setKey: (key: number) => void;
    setReverb: (reverb: KaraokeReverb) => void;
    setAlignOffsets: (offsets: LineOffset[]) => void;
    setPresetId: (id: VocalPresetId) => void;
    setSmartGuideOn: (on: boolean) => void;
};

const appendRange = (ranges: TimeRange[], from: number, seconds: number): TimeRange[] => {
    if (!Number.isFinite(from) || !Number.isFinite(seconds) || seconds <= 0) return ranges;
    const to = from + seconds;
    const last = ranges.at(-1);
    if (last && Math.abs(last[1] - from) < 0.08) return [...ranges.slice(0, -1), [last[0], to]];
    return [...ranges, [from, to]];
};

export const useKaraokeTakeStore = create<KaraokeTakeState>((set) => ({
    durationSec: 0,
    recording: false,
    vocalRanges: [],
    backingRanges: [],
    segments: [],
    combo: 0,
    bestCombo: 0,
    guideOn: false,
    monitorOn: true,
    denoiseMode: 'off',
    denoiseStrength: 0.6,
    eqId: 'flat',
    toneTilt: 0.5,
    delayMs: 0,
    key: 0,
    reverb: 'off',
    alignOffsets: [],
    presetId: 'studio',
    smartGuideOn: false,

    beginTake: (durationSec) => set({
        durationSec,
        recording: true,
        vocalRanges: [],
        backingRanges: [],
        segments: [],
        combo: 0,
        bestCombo: 0,
        denoiseMode: 'off',
        denoiseStrength: 0.6,
        eqId: 'flat',
        toneTilt: 0.5,
        // 对齐是「这一场」的参数：重唱/新一场不能把上一场的手动延迟与逐句偏移带进评分和混音。
        // 监听链实测出延迟后会自己写回来。
        delayMs: 0,
        alignOffsets: [],
    }),
    stopRecording: () => set({ recording: false }),
    trimVocalAt: (cut) => set(state => ({
        vocalRanges: state.vocalRanges
            .filter(([from]) => from < cut)
            .map(([from, to]) => [from, Math.min(to, cut)] as TimeRange),
    })),
    extend: (from, seconds) => set(state => ({
        vocalRanges: appendRange(state.vocalRanges, from, seconds),
        backingRanges: appendRange(state.backingRanges, from, seconds),
    })),
    // 片段重唱：同一句重录后按 index 覆盖，不能 append（否则这句分数会被计两次）。
    retakeSegment: (result) => set(state => {
        const index = state.segments.findIndex(segment => segment.index === result.index);
        const segments = index >= 0
            ? state.segments.map((segment, at) => (at === index ? result : segment))
            : [...state.segments, result];
        const combo = result.score >= 80 ? state.combo + 1 : (result.score < 60 ? 0 : state.combo);
        return { segments, combo, bestCombo: Math.max(state.bestCombo, combo) };
    }),
    finishSegment: (result) => set(state => {
        const combo = result.score >= 80 ? state.combo + 1 : (result.score < 60 ? 0 : state.combo);
        return {
            segments: [...state.segments, result],
            combo,
            bestCombo: Math.max(state.bestCombo, combo),
        };
    }),
    setGuideOn: (on) => set({ guideOn: on }),
    setMonitorOn: (on) => set({ monitorOn: on }),
    setDenoiseMode: (mode) => set({ denoiseMode: mode }),
    setDenoiseStrength: (value) => set({ denoiseStrength: Math.max(0, Math.min(1, value)) }),
    setEqId: (id) => set({ eqId: id }),
    setToneTilt: (value) => set({ toneTilt: Math.max(0, Math.min(1, value)) }),
    // 手动改延迟就是覆盖自动对齐：逐句残差一并清掉，免得两套补偿叠在一起。
    setDelayMs: (ms) => set({ delayMs: clampDelayMs(ms), alignOffsets: [] }),
    setKey: (key) => set({ key: Math.max(-5, Math.min(5, key)) }),
    setReverb: (reverb) => set({ reverb }),
    setAlignOffsets: (offsets) => set({ alignOffsets: offsets }),
    setPresetId: (id) => set({ presetId: id }),
    setSmartGuideOn: (on) => set({ smartGuideOn: on }),
}));

/** 结算总分：按应唱字数加权，再加最多 3 分的连击加成。 */
export const totalKaraokeScore = (segments: readonly KaraokeSegmentResult[], bestCombo: number): number => {
    if (segments.length === 0) return 0;
    // 片段重唱会在数组里留下同 index 的旧记录：按 index 取最后一条，别把同一句算两遍。
    const latest = new Map<number, KaraokeSegmentResult>();
    segments.forEach(segment => latest.set(segment.index, segment));
    const unique = [...latest.values()];
    let sum = 0;
    let words = 0;
    unique.forEach((segment) => {
        sum += segment.score * segment.words;
        words += segment.words;
    });
    return Math.min(100, sum / Math.max(1, words) + Math.min(bestCombo, 3));
};
