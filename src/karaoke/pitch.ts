import { buildWordGraphemeTimings } from '../utils/lyrics/graphemeTiming';
import { createStaffCreditMatcher, detectLeadingStaffBlock } from '../utils/lyrics/staffCredits';
import type { Line } from '../types';
import type { KaraokeGuidePitch } from './guidePitchRun';

// src/karaoke/pitch.ts
// 麦克风音高：YIN 的差分函数（不分配数组以外的对象，60 fps 也撑得住）。
// 引导音高只从原唱的人声分轨反推（guidePitchRun.ts）：原唱没唱到的字就不出音符，不再用编出来的音阶兜底 ——
// 编出来的曲线跟伴奏、跟原唱都没关系，等于让人跟着一段假旋律唱，分数也就没有意义。
// 评分与音准轨都只依赖这里返回的 MIDI 数。

const MIN_HZ = 70;
const MAX_HZ = 1100;
/** 人声反推引导音高的帧率：25 fps，一帧 40 ms。 */
export const GUIDE_FPS = 25;

export type PitchSample = { midi: number; clarity: number };

export const detectPitch = (samples: Float32Array, sampleRate: number): PitchSample | null => {
    // 比最低基频的两个周期还短就没有可判的周期（流式读取的尾巴上会出现这种窗）。
    if (samples.length < 64) return null;
    let power = 0;
    for (let i = 0; i < samples.length; i += 1) power += samples[i] * samples[i];
    const rms = Math.sqrt(power / samples.length);
    if (rms < 0.008) return null;                 // 静音/底噪，不计分

    const maxLag = Math.min(Math.floor(sampleRate / MIN_HZ), samples.length - 2);
    const minLag = Math.max(2, Math.floor(sampleRate / MAX_HZ));
    if (maxLag <= minLag + 1) return null;
    let bestLag = -1;
    let bestValue = Number.POSITIVE_INFINITY;
    let running = 0;
    const normalizedDiff = new Float32Array(maxLag - minLag + 2);
    let firstBelow = -1;

    for (let lag = minLag; lag <= maxLag; lag += 1) {
        let diff = 0;
        for (let i = 0; i < samples.length - lag; i += 1) {
            const delta = samples[i] - samples[i + lag];
            diff += delta * delta;
        }
        running += diff;
        const normalized = running > 0 ? diff / (running / (lag - minLag + 1)) : 1;
        normalizedDiff[lag - minLag] = normalized;
        if (normalized < bestValue) {
            bestValue = normalized;
            bestLag = lag;
        }
        // YIN 的绝对门限：找到第一个足够周期性的 lag 就停，比取全局最小更抗泛音。
        // 再多算两个 lag，给抛物线插值留出右邻点（整数 lag 在 4 kHz 上有半个半音的量化误差）。
        if (firstBelow < 0 && normalized < 0.12) firstBelow = lag;
        if (firstBelow >= 0 && lag >= firstBelow + 2) break;
    }

    if (bestLag < 0 || bestValue > 0.5) return null;
    let period = bestLag;
    const before = normalizedDiff[bestLag - minLag - 1];
    const at = normalizedDiff[bestLag - minLag];
    const after = normalizedDiff[bestLag - minLag + 1];
    const denominator = before - 2 * at + after;
    if (before > 0 && after > 0 && Math.abs(denominator) > 1e-8) {
        const shift = 0.5 * (before - after) / denominator;
        if (Number.isFinite(shift) && Math.abs(shift) <= 1) period = bestLag + shift;
    }
    const freq = sampleRate / period;
    return { midi: 69 + 12 * Math.log2(freq / 440), clarity: 1 - bestValue };
};

/** 把整八度差折回参考附近：YIN 偶尔把一整句判低/高一个八度（UltraStar 与 Nightingale 都这么修）。 */
export const foldToOctave = (midi: number, reference: number): number => midi - 12 * Math.round((midi - reference) / 12);

/** 离参考音正好一个八度（10.5~13.5 个半音）才算八度跳变；十度大跳（10 个半音）要留住。
 *  检测器的八度错误是「同一个音被判到隔壁八度」，偏差一定贴着 12，不会正好等于十度。 */
const isOctaveJump = (offset: number): boolean => Math.abs(offset) >= 10.5 && Math.abs(offset) <= 13.5;

/**
 * 帧级八度跳变修复（离线，读完人声轨后跑一次）。
 *
 * 采样点上的八度错误是「孤立」的：整句都在 55 附近，某一帧突然跳到 67，再跳回来。
 * 所以判据不是全局均值，而是**这一帧前后 0.65 秒的中位数** —— 持续的真实八度变化会因为
 * 中位数跟着移动而保留下来，孤立的跳帧才会被折回去。这是 librosa.pyin 的 Viterbi 平滑
 * 与 USDX 的 ±12 归位之间最省事的一个折中：不做全局状态搜索，也不需要概率模型，
 * 但对「人声轨里偶发跳八度」这种噪声正好对症。
 *
 * 返回修掉的帧数，方便日志里看清这一首到底有多脏。
 */
export const repairOctaveJumps = (midi: Float32Array, clarity: Float32Array, fps: number, windowSec = 0.65): number => {
    const radius = Math.max(2, Math.round(windowSec * fps));
    const voiced: number[] = [];
    for (let i = 0; i < midi.length; i += 1) {
        if (clarity[i] > 0.45 && midi[i] > 0) voiced.push(i);
    }
    if (voiced.length < 3) return 0;
    const values = voiced.map(index => midi[index]);
    let fixed = 0;
    for (let k = 0; k < voiced.length; k += 1) {
        const index = voiced[k];
        const from = Math.max(0, k - radius);
        const to = Math.min(voiced.length - 1, k + radius);
        const around = values.slice(from, to + 1).sort((a, b) => a - b);
        const median = around[around.length >> 1];
        const offset = midi[index] - median;
        if (!isOctaveJump(offset)) continue;
        midi[index] -= 12 * Math.round(offset / 12);
        fixed += 1;
    }
    return fixed;
};

/**
 * 帧级 Viterbi：pYIN/CREPE 真正做的事 —— 用状态序列而不是逐帧 argmax 决定 F0。
 * 状态是全局中位音 ±18 个半音的半音格，外加一个 unvoiced 状态；转移代价只惩罚超过
 * max_transition_rate 的部分，观测代价用 clarity 加权。这样孤立八度跳帧会被压回，
 * 持续的真八度换段因为后面几十帧都在支撑它而保留。
 */
export const viterbiDecodeFrames = (
    midi: Float32Array,
    clarity: Float32Array,
    fps: number,
    energy?: Float32Array,
): Float32Array | null => {
    const frames = midi.length;
    if (frames < 3 || clarity.length < frames) return null;
    const voicedFrames: number[] = [];
    for (let i = 0; i < frames; i += 1) {
        if (clarity[i] > 0.45 && midi[i] > 0) voicedFrames.push(i);
    }
    if (voicedFrames.length < 3) return null;
    const values = voicedFrames.map(index => midi[index]).sort((a, b) => a - b);
    const center = Math.round(values[values.length >> 1]);
    const radius = 18;
    const voicedCount = radius * 2 + 1;
    const unvoiced = voicedCount;
    const stateCount = voicedCount + 1;
    const stateMidi = (state: number) => center + state - radius;
    const dt = 1 / Math.max(1, fps);
    const maxStep = 8 * dt;
    const switchCost = 2;

    const costs = new Float64Array(stateCount);
    const nextCosts = new Float64Array(stateCount);
    const parents = new Uint8Array(frames * stateCount);
    const decoded = new Float32Array(frames);
    for (let i = 0; i < frames; i += 1) {
        const isVoiced = clarity[i] > 0.45 && midi[i] > 0 && (!energy || energy[i] > 0.008);
        for (let state = 0; state < stateCount; state += 1) {
            const observation = state === unvoiced
                ? (isVoiced ? switchCost * 8 : 0)
                : Math.abs(stateMidi(state) - midi[i]) + (isVoiced ? (1 - clarity[i]) * 4 : switchCost * 2);
            if (i === 0) {
                costs[state] = observation;
                parents[state] = state;
                continue;
            }
            let best = Number.POSITIVE_INFINITY;
            let bestFrom = 0;
            for (let from = 0; from < stateCount; from += 1) {
                const transition = from === unvoiced || state === unvoiced
                    ? (from === state ? 0 : switchCost)
                    : Math.max(0, Math.abs(state - from) - maxStep) * 2;
                const total = costs[from] + transition + observation;
                if (total < best) {
                    best = total;
                    bestFrom = from;
                }
            }
            nextCosts[state] = best;
            parents[i * stateCount + state] = bestFrom;
        }
        costs.set(nextCosts);
    }

    let state = 0;
    for (let i = 1; i < stateCount; i += 1) if (costs[i] < costs[state]) state = i;
    const path = new Uint8Array(frames);
    for (let i = frames - 1; i >= 0; i -= 1) {
        path[i] = state;
        if (i > 0) state = parents[i * stateCount + state];
    }
    for (let i = 0; i < frames; i += 1) decoded[i] = path[i] === unvoiced ? 0 : stateMidi(path[i]);
    return decoded;
};

/**
 * 音准板要画的音高范围：取窗口内实际出现的音，上下各留 2 个半音，至少 12 个半音的跨度。
 *
 * 以前这里写死 58–70（以 C4 为中心 ±6），可一首歌的真音域常常横跨十五度以上 ——
 * 低的人声（G3 附近）整条落到画布外面，只剩最高几个音贴着底边，看起来就像「引导音准
 * 全在底部」。纵轴跟着音符走，高潮自然就画在高处。
 */
export const pitchRangeOf = (midis: readonly number[], minSpan = 12, pad = 2): { low: number; high: number } => {
    if (midis.length === 0) return { low: 58, high: 70 };
    let low = Infinity;
    let high = -Infinity;
    midis.forEach((midi) => {
        if (!Number.isFinite(midi)) return;
        if (midi < low) low = midi;
        if (midi > high) high = midi;
    });
    if (!Number.isFinite(low) || !Number.isFinite(high)) return { low: 58, high: 70 };
    low -= pad;
    high += pad;
    if (high - low < minSpan) {
        const center = (low + high) / 2;
        low = center - minSpan / 2;
        high = center + minSpan / 2;
    }
    return { low, high };
};

/** 一个字的音高来自哪里：voice=那一刻人声轨里有音符；none=人声轨里没有。歌词不产生音高。 */
export type PitchSource = 'voice' | 'none';
export type GuideCharPitch = { midi: number | null; source: PitchSource };

/**
 * 第 1 层：帧级有声判据。clarity 只说明"有周期"，伴奏串到人声轨时也会很高；
 * 再用逐帧 RMS 与全曲中位能量的比例挡掉低能量残响。旧缓存没有 energy，退回纯 clarity。
 */
const energyThresholdOf = (guide: KaraokeGuidePitch): number => {
    if (!guide.energy) return 0;
    const values: number[] = [];
    const all: number[] = [];
    for (let i = 0; i < guide.midi.length; i += 1) {
        const level = guide.energy[i];
        const voiced = guide.clarity[i] > 0.45 && guide.midi[i] > 0;
        // 噪声底只从真正的无声帧取；整首都唱满时不能把自己的能量当底噪。
        if (!voiced && level > 0) all.push(level);
        if (voiced && level > 0) values.push(level);
    }
    if (values.length < 8) return 0.01;
    values.sort((a, b) => a - b);
    all.sort((a, b) => a - b);
    const noiseFloor = all.length >= 20 ? all[Math.floor(all.length * 0.1)] : 0;
    return Math.max(0.012, noiseFloor * 2.5, values[values.length >> 1] * 0.35);
};

const isVoicedFrame = (guide: KaraokeGuidePitch, frame: number, energyFloor: number): boolean =>
    guide.clarity[frame] > 0.45 && guide.midi[frame] > 0
    && (!guide.energy || guide.energy[frame] >= energyFloor);

/** 同一个音内部 ±3 个半音的抖动不切段；超过就当换了一个台阶。 */
const PITCH_STEP_SPLIT = 3;
/** 一帧以内的检测空洞（40 ms）算同一个音；尾音残帧不该被两帧空洞连成长音。 */
const VOICED_GAP_FRAMES = 1;
/** 至少三帧（120 ms）连续有声才算一个音：一两帧的残帧直接丢掉。 */
const MIN_NOTE_FRAMES = 3;

/** 把人声帧切成一段段音高：只读 midi/clarity，完全不看歌词。 */
const notesFromGuide = (guide: KaraokeGuidePitch): GuideNote[] => {
    const notes: GuideNote[] = [];
    const energyFloor = energyThresholdOf(guide);
    let start = -1;
    let gap = 0;
    let lastMidi = 0;
    let values: number[] = [];
    const flush = (endFrame: number) => {
        if (start >= 0 && values.length >= MIN_NOTE_FRAMES) {
            values.sort((a, b) => a - b);
            notes.push({
                start: start / GUIDE_FPS,
                end: endFrame / GUIDE_FPS,
                midi: values[values.length >> 1],
                line: -1,
                source: 'voice',
            });
        }
        start = -1;
        gap = 0;
        lastMidi = 0;
        values = [];
    };

    for (let frame = 0; frame < guide.midi.length; frame += 1) {
        if (!isVoicedFrame(guide, frame, energyFloor)) {
            gap += 1;
            if (gap > VOICED_GAP_FRAMES) flush(frame - gap + 1);
            continue;
        }
        const midi = guide.midi[frame];
        const splits = start >= 0 && Math.abs(midi - lastMidi) > PITCH_STEP_SPLIT;
        if (splits) {
            flush(frame);
        }
        if (start < 0) start = frame;
        gap = 0;
        lastMidi = midi;
        values.push(midi);
    }
    flush(guide.midi.length);
    return notes;
};

/**
 * 只从人声分轨生成的引导音符带：短离群段归位、相邻近似音合并。
 * 没有任何基于歌词的补点、插值或兜底 —— 歌没唱到的地方就是空的。
 */
export const buildGuideNotes = (guide?: KaraokeGuidePitch | null): GuideNote[] => {
    if (!guide) return [];
    const raw = mergeAdjacentNotes(notesFromGuide(guide));
    const repaired = repairShortOutliers(raw);
    const cleaned = dropShortNoiseClusters(dropOffKeyClusters(dropSparseNotes(repaired)));
    return mergeAdjacentNotes(cleaned);
};

type IndexedLine = { line: Line; index: number };

/**
 * 只保留正文歌词：开头标题/歌手/作词作曲等署名行不是唱的词。
 * 这些行有时间轴，但绝不能作为「允许出音」的闸门，否则前奏又会冒出一排假音准。
 */
const actualLyricLines = (lines: readonly Line[]): IndexedLine[] => {
    // 标题行本身当作 meta：没有歌曲信息时 detectLeadingStaffBlock 不会跳过「夜曲」这类裸标题，
    // 于是署名块整段识别失败，前奏又会被当成正文歌词。
    const matcher = createStaffCreditMatcher();
    const credits = detectLeadingStaffBlock(lines as Line[], matcher, {
        meta: { title: lines[0]?.fullText ?? '' },
    });
    const skip = new Set(credits?.memberIndexes ?? []);
    for (let i = 0; i < (credits?.headerLineCount ?? 0); i += 1) skip.add(i);
    // 单行署名不足以成块，但开头几行仍明显是「作词：X」时，绝不能拿它当歌词闸门。
    if (!credits) {
        let firstStaff = -1;
        for (let i = 0; i < Math.min(4, lines.length); i += 1) {
            if (matcher(lines[i])) { firstStaff = i; break; }
        }
        // 找到单行署名时，它前面的裸标题也一起跳过。
        if (firstStaff >= 0) for (let i = 0; i <= firstStaff; i += 1) skip.add(i);
    }
    return lines.map((line, index) => ({ line, index })).filter(item => !skip.has(item.index));
};

/** 正文歌词行（不含开头署名/歌曲信息）：逐字对齐、音符谱与引导带都只处理这些行。 */
export const lyricLinesOf = (lines: readonly Line[]): IndexedLine[] => actualLyricLines(lines);

/**
 * 歌词闸门：人声音符必须在正文歌词的时间窗里才画，音高仍只来自人声帧。
 * 音符终点取 min(人声实际结束, 歌词字结束) —— 歌词尾音写得再长，也不会把已经结束的人声拉长。
 */const gateNotesByLyrics = (notes: readonly GuideNote[], lines: readonly IndexedLine[]): GuideNote[] => {
    const out: GuideNote[] = [];
    lines.forEach(({ line, index }) => {
        line.words.flatMap(word => buildWordGraphemeTimings(word)).forEach((char) => {
            let best: GuideNote | null = null;
            let bestOverlap = 0;
            for (const note of notes) {
                const start = Math.max(note.start, char.startTime);
                const end = Math.min(note.end, char.endTime);
                const overlap = end - start;
                if (overlap > bestOverlap) {
                    best = note;
                    bestOverlap = overlap;
                }
            }
            if (!best || bestOverlap < 0.04) return;
            out.push({
                start: Math.max(best.start, char.startTime),
                end: Math.min(best.end, char.endTime),
                midi: best.midi,
                line: index,
                source: best.source,
            });
        });
    });
    return out;
};

/**
 * 全曲引导音符带：先由人声帧生成，再以正文歌词为闸门。
 * 没有歌词、或只剩署名/歌曲信息行时，整条带一定是空的；前奏、间奏、乐器段同理。
 */
export const buildPitchEnvelope = (guide?: KaraokeGuidePitch | null, lines?: readonly Line[] | null): GuideNote[] => {
    if (!guide || !lines || lines.length === 0) return [];
    const actual = actualLyricLines(lines);
    if (actual.length === 0) return [];
    const raw = buildGuideNotes(guide);
    if (raw.length === 0) return [];
    const gated = gateNotesByLyrics(raw, actual);
    const smoothed = viterbiSmoothNotes(repairShortOutliers(gated));
    const cleaned = dropShortNoiseClusters(snapToLocalPitch(smoothed));
    // 最后补缺：只补正文歌词区里、前后人声音符都在且音高连贯的那一格。
    return mergeAdjacentNotes(fillLocalGaps(cleaned));
};

/** 某一时刻的歌词字拿到了什么音高：只是从人声音符带里查表，查不到就是 none。 */
const guideForLineWithNotes = (line: Line, notes: readonly GuideNote[]): GuideCharPitch[] =>
    line.words.flatMap(word => buildWordGraphemeTimings(word)).map((char) => {
        const note = noteAt(notes, (char.startTime + char.endTime) / 2);
        return note ? { midi: note.midi, source: 'voice' as const } : { midi: null, source: 'none' as const };
    });

export const guideForLineDetailed = (line: Line, guide?: KaraokeGuidePitch | null): GuideCharPitch[] =>
    guideForLineWithNotes(line, buildPitchEnvelope(guide, [line]));

export const guideForLine = (line: Line, guide?: KaraokeGuidePitch | null): Array<number | null> =>
    guideForLineDetailed(line, guide).map(item => item.midi);

/** 全曲逐字对照（含来源），供 CDP 核查人声轨有没有覆盖到歌词位置。 */
export const guideChars = (lines: readonly Line[], guide?: KaraokeGuidePitch | null): Array<GuideCharPitch & {
    char: string; start: number; end: number; line: number;
}> => {
    const out: Array<GuideCharPitch & { char: string; start: number; end: number; line: number }> = [];
    const notes = buildPitchEnvelope(guide, lines);
    actualLyricLines(lines).forEach(({ line, index }) => {
        const chars = line.words.flatMap(word => buildWordGraphemeTimings(word));
        guideForLineWithNotes(line, notes).forEach((item, i) => {
            out.push({ ...item, char: chars[i].char, start: chars[i].startTime, end: chars[i].endTime, line: index });
        });
    });
    return out;
};

export type GuideNote = {
    start: number;
    end: number;
    midi: number;
    line: number;
    source: PitchSource;
};

/**
 * 升降调后把引导/评分的目标音高整体平移 key 个半音（麦克风检测值不动，唱的人确实唱高了）。
 * 伴奏和引导人声已在 worklet 里移调，目标带必须跟着走，否则分永远差 key 个半音。
 */
export const shiftEnvelopeMidi = (notes: readonly GuideNote[], semitones: number): GuideNote[] => (
    semitones === 0 ? notes as GuideNote[] : notes.map(note => ({ ...note, midi: note.midi + semitones }))
);

/**
 * 相邻只差一点点的音高合成一条线：YIN 在同一个长音上每帧也会晃 ±0.5 个半音，
 * 按 2 个半音切段后会出现一截截错开的短虚线。差不到 1 个半音、空档不超过 0.3 s
 * 的相邻音按持续时间加权平均；真实的二度以上跳进仍分开画。
 */
const MERGE_SEMITONES = 0.95;
const MERGE_GAP_SEC = 0.3;

export const mergeAdjacentNotes = (notes: GuideNote[]): GuideNote[] => {
    const merged: GuideNote[] = [];
    notes.forEach((note) => {
        const last = merged.at(-1);
        const duration = Math.max(0.01, note.end - note.start);
        if (!last || Math.abs(note.midi - last.midi) > MERGE_SEMITONES || note.start - last.end > MERGE_GAP_SEC) {
            merged.push({ ...note });
            return;
        }
        const lastDuration = Math.max(0.01, last.end - last.start);
        last.midi = (last.midi * lastDuration + note.midi * duration) / (lastDuration + duration);
        last.end = Math.max(last.end, note.end);
        if (note.source === 'voice') last.source = 'voice';
    });
    return merged;
};

const OUTLIER_MIN_SEMITONES = 6;
const OUTLIER_MAX_RUN_SEC = 1.2;
const OUTLIER_CONTEXT_SEC = 3.5;
const OUTLIER_CONTEXT_SPREAD = 3;

const medianOf = (values: readonly number[]): number => {
    const sorted = [...values].sort((a, b) => a - b);
    if (sorted.length === 0) return 0;
    const middle = sorted.length >> 1;
    // 偶数个邻居取中间两个的平均：以前取靠后那个，两个邻居时会被偏高的一帧带跑，
    // 截图里 73.7 的尖刺就是这样躲过修复的。
    return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
};

/**
 * 丢掉孤立的残帧音符：尾音结束后 YIN 偶尔还在一两帧上定出音高，左右又找不到同音区的音，
 * 这种短点既不能代表歌词尾音，也没有可归位的目标，直接删掉比画一条假台阶好。
 */
export const dropSparseNotes = (notes: GuideNote[]): GuideNote[] => {
    const MIN_SPARSE_SEC = 0.16;
    return notes.filter((note, index) => {
        if (note.end - note.start >= MIN_SPARSE_SEC) return true;
        return notes.some((other, otherIndex) => otherIndex !== index
            && Math.abs((other.start + other.end) / 2 - (note.start + note.end) / 2) <= 0.5
            && Math.abs(other.midi - note.midi) <= 4);
    });
};

/**
 * 前奏/尾奏里人声分轨残留的一段短音，整簇都远离全曲的主音域时丢掉。
 * 判据完全来自音频本身：以全曲音符中位音为中心，超过 12 个半音且整簇不到 1.5 秒才算误判；
 * 持续的真高音/真低音不会因为时长长而被误删。
 */
export const dropOffKeyClusters = (notes: GuideNote[]): GuideNote[] => {
    // 按持续时间加权：前奏那一两秒的噪声不能和一整首歌的音符各算一票，把中位音带偏。
    const weighted: number[] = [];
    notes.forEach((note) => {
        const count = Math.max(1, Math.round(Math.max(0.01, note.end - note.start) / 0.04));
        for (let i = 0; i < count; i += 1) weighted.push(note.midi);
    });
    const globalMedian = medianOf(weighted);
    const keep = new Set(notes.map((_, index) => index));
    let cluster: number[] = [];
    const flush = () => {
        if (cluster.length === 0) return;
        const first = notes[cluster[0]];
        const last = notes[cluster[cluster.length - 1]];
        const span = last.end - first.start;
        if (span <= 1.5) cluster.forEach(index => keep.delete(index));
        cluster = [];
    };
    notes.forEach((note, index) => {
        const offKey = Math.abs(note.midi - globalMedian) >= 12;
        const previous = notes[index - 1];
        if (!offKey || (previous && note.start - previous.end > 1)) {
            flush();
            if (offKey) cluster.push(index);
            return;
        }
        cluster.push(index);
    });
    flush();
    return notes.filter((_, index) => keep.has(index));
};

/**
 * 短噪声簇：一两个短音凑在一起，附近也只有同类短音、没有一段正常长度的音 —
 * 这正是前奏歌曲信息行、尾音拖尾叠上伴奏分轨误差的样子。整簇丢掉，不逐个纠结音高。
 */
export const dropShortNoiseClusters = (notes: GuideNote[]): GuideNote[] => {
    const SHORT_SEC = 0.3;
    const LONG_SEC = 0.4;
    const CLUSTER_GAP = 0.5;
    const NEAR_SEC = 2.5;
    const clusters: Array<{ indexes: number[]; start: number; end: number; short: boolean }> = [];
    notes.forEach((note, index) => {
        const last = clusters.at(-1);
        if (!last || note.start - last.end > CLUSTER_GAP) {
            clusters.push({ indexes: [index], start: note.start, end: note.end, short: note.end - note.start < SHORT_SEC });
            return;
        }
        last.indexes.push(index);
        last.end = Math.max(last.end, note.end);
        last.short = last.short && note.end - note.start < SHORT_SEC;
    });
    const longNear = (cluster: { start: number; end: number }, direction: -1 | 1) => notes.some((note) => {
        const duration = note.end - note.start;
        if (duration < LONG_SEC) return false;
        const gap = direction === -1 ? cluster.start - note.end : note.start - cluster.end;
        return gap >= 0 && gap <= NEAR_SEC;
    });
    const drop = new Set<number>();
    clusters.forEach((cluster) => {
        if (cluster.indexes.length > 2 || !cluster.short) return;
        if (!longNear(cluster, -1) && !longNear(cluster, 1)) {
            cluster.indexes.forEach(index => drop.add(index));
        }
    });
    return notes.filter((_, index) => !drop.has(index));
};

/**
 * 局部补缺：一条连贯的线中间丢了一个音，前后音高只差一点、空档不长时把这段补上。
 * 补的是前后人声音符的中间值，不是编音阶；只在歌词闸门之后调用，所以只补正文歌词区。
 *
 * 0.8 s / 2 半音的旧档太保守：换气口、短间奏留下的 1 s 空档看上去像断开的虚线。
 * 现在补到 1.2 s、3 半音；再长或跨度过大的空档仍留空 —— 那更像真的停顿或跳进。
 */
export const fillLocalGaps = (notes: GuideNote[]): GuideNote[] => {
    const MAX_GAP_SEC = 1.2;
    const MAX_STEP = 3;
    const out: GuideNote[] = [];
    notes.forEach((note) => {
        const last = out.at(-1);
        const gap = last ? note.start - last.end : 0;
        if (last && gap >= 0.12 && gap <= MAX_GAP_SEC && Math.abs(note.midi - last.midi) <= MAX_STEP
            && note.end - note.start >= 0.12 && last.end - last.start >= 0.12) {
            out.push({
                start: last.end,
                end: note.start,
                midi: (last.midi + note.midi) / 2,
                line: last.line,
                source: last.source,
            });
        }
        out.push({ ...note });
    });
    return out;
};

/**
 * 轻量 Note-level Viterbi：pYIN/CREPE 用最大转移率约束 F0 序列，这里在音符层做同样的取舍。
 * 每个音的候选音高来自它自己与 ±2 s 内较长音符的音高；转移代价只惩罚超出
 * VITERBI_RATE（半音/秒）允许范围的部分，所以真实跳进有足够长的持续音时会胜出，
 * 而一两帧的孤立尖刺因为邻居都指向主线会被拉回去。
 */
const VITERBI_RATE = 16;
const VITERBI_TRANSITION_WEIGHT = 1.5;
const VITERBI_OBSERVATION_WEIGHT = 4;

export const viterbiSmoothNotes = (notes: GuideNote[]): GuideNote[] => {
    const sorted = [...notes].sort((a, b) => a.start - b.start);
    if (sorted.length < 2) return sorted;

    const candidates = sorted.map((note) => {
        const center = (note.start + note.end) / 2;
        const values = new Set<number>([Math.round(note.midi * 100) / 100]);
        sorted.forEach((other) => {
            if (other === note || other.end - other.start < 0.2) return;
            if (Math.abs((other.start + other.end) / 2 - center) <= 2) {
                values.add(Math.round(other.midi * 100) / 100);
            }
        });
        return [...values].sort((a, b) => a - b);
    });

    type Path = { cost: number; index: number };
    const firstDuration = Math.max(0.01, sorted[0].end - sorted[0].start);
    let dp: Path[] = candidates[0].map((candidate, index) => ({
        cost: VITERBI_OBSERVATION_WEIGHT * firstDuration * Math.abs(candidate - sorted[0].midi),
        index,
    }));
    const parent: number[][] = [];

    for (let i = 1; i < sorted.length; i += 1) {
        const note = sorted[i];
        const previous = sorted[i - 1];
        const gap = Math.max(0.04, note.start - previous.end);
        const allowed = VITERBI_RATE * gap + 1;
        const duration = Math.max(0.01, note.end - note.start);
        const next: Path[] = candidates[i].map((candidate, state) => {
            let best: Path = { cost: Number.POSITIVE_INFINITY, index: 0 };
            dp.forEach((path, from) => {
                const jump = Math.max(0, Math.abs(candidate - candidates[i - 1][path.index]) - allowed);
                const cost = path.cost + VITERBI_TRANSITION_WEIGHT * jump
                    + VITERBI_OBSERVATION_WEIGHT * duration * Math.abs(candidate - note.midi);
                if (cost < best.cost) best = { cost, index: from };
            });
            parent[i] = parent[i] ?? [];
            parent[i][state] = best.index;
            return { cost: best.cost, index: state };
        });
        dp = next;
    }

    let state = 0;
    dp.forEach((path, index) => { if (path.cost < dp[state].cost) state = index; });
    const path = new Array<number>(sorted.length);
    for (let i = sorted.length - 1; i >= 0; i -= 1) {
        path[i] = state;
        if (i > 0) state = parent[i][state] ?? 0;
    }
    return sorted.map((note, index) => ({ ...note, midi: candidates[index][path[index]] }));
};

/**
 * 局部主线归位：CREPE/torchcrepe 与 pYIN 的做法都是先用置信度/静音门限剔掉不可靠帧，
 * 再对剩下的 F0 做时间连续解码；落在主旋律之外的短点不是"另一个音"，而是误判。
 *
 * 这里只用时长较长的邻居估一条局部主线（时长加权中位数），把短到 0.6s 以内、
 * 又偏离主线 5 个半音以上的孤立点拉回来。长音不动，所以真实的八度换段和转调保留；
 * 5 个半音以内的小跳进若只持续半秒以内，会被当成误判抹平 —— 这是「画面更成线」的代价。
 */
export const snapToLocalPitch = (notes: GuideNote[]): GuideNote[] => {
    const CONTEXT_SEC = 2;
    const MAX_SHORT_SEC = 0.6;
    const MIN_LONG_SEC = 0.25;
    const MIN_CONTEXT_SEC = 0.6;
    const MIN_DEVIATION = 5;
    const fixed = notes.map(note => ({ ...note }));

    // 多跑一轮：相邻两个坏点第一轮都会被对方干扰，第二轮它们都贴到主线上了。
    for (let pass = 0; pass < 2; pass += 1) {
        fixed.forEach((note, index) => {
            const duration = note.end - note.start;
            if (duration > MAX_SHORT_SEC) return;
            const weighted: number[] = [];
            let contextDuration = 0;
            fixed.forEach((other, otherIndex) => {
                if (otherIndex === index) return;
                const otherDuration = other.end - other.start;
                if (otherDuration < MIN_LONG_SEC) return;
                const gap = other.end < note.start ? note.start - other.end : other.start - note.end;
                if (gap > CONTEXT_SEC) return;
                const weight = Math.max(1, Math.round(otherDuration / 0.04));
                for (let i = 0; i < weight; i += 1) weighted.push(other.midi);
                contextDuration += otherDuration;
            });
            if (contextDuration < MIN_CONTEXT_SEC || weighted.length === 0) return;
            const center = medianOf(weighted);
            if (Math.abs(note.midi - center) >= MIN_DEVIATION) note.midi = center;
        });
    }
    return fixed;
};

/**
 * 短离群段修复：截图里那种「前后都在同一条线上，中间突然冒出一两截短横线」是 YIN 在
 * 换气/清辅音上偶发判成泛音或隔壁八度。这里直接在整首人声音符带上修，不经过歌词。
 *
 * 只改同时满足下面条件的 1~2 个连续音：
 *   - 总时长不超过 1.2 s（短句/换气）；
 *   - 前后 3.5 s 内各自至少有 1 个音，且两边中位数相差不超过 3 个半音；
 *   - 这段自己的中位音高离前后中位数至少 6 个半音。
 * 持续的真八度换段、真实的跳进后不回来、以及长音都不动。
 */
export const repairShortOutliers = (notes: GuideNote[]): GuideNote[] => {
    const fixed = [...notes].sort((a, b) => a.start - b.start).map(note => ({ ...note }));
    const context = (from: number, to: number, direction: -1 | 1, endIndex: number) => {
        const values: number[] = [];
        for (let i = endIndex; i >= 0 && i < fixed.length; i += direction) {
            const note = fixed[i];
            if (direction === -1 ? note.end < from : note.start > to) break;
            values.push(note.midi);
            if (values.length >= 3) break;
        }
        return values;
    };

    let i = 0;
    while (i < fixed.length) {
        const run = [i];
        // 把相邻、音高接近的 1~2 个音当成一个候选段：两个离群字常常被分在两行。
        while (run.length < 2) {
            const last = fixed[run[run.length - 1]];
            const next = fixed[i + run.length];
            if (!next || next.start - last.end > 0.5 || Math.abs(next.midi - fixed[i].midi) > 3) break;
            run.push(i + run.length);
        }
        const end = run[run.length - 1];
        const startNote = fixed[i];
        const endNote = fixed[end];
        const duration = endNote.end - startNote.start;
        if (duration <= OUTLIER_MAX_RUN_SEC) {
            const before = context(startNote.start - OUTLIER_CONTEXT_SEC, startNote.start, -1, i - 1);
            const after = context(endNote.end, endNote.end + OUTLIER_CONTEXT_SEC, 1, end + 1);
            const beforeMedian = before.length ? medianOf(before) : null;
            const afterMedian = after.length ? medianOf(after) : null;
            const contextMedian = beforeMedian !== null && afterMedian !== null
                ? medianOf([...before, ...after])
                : beforeMedian ?? afterMedian!;
            const runMedian = medianOf(run.map(index => fixed[index].midi));
            const beforeGap = beforeMedian === null ? 0 : Math.abs(runMedian - beforeMedian);
            const afterGap = afterMedian === null ? 0 : Math.abs(runMedian - afterMedian);
            // 两边都远离这段才算离群；只有一边邻居时也允许：句首/句尾那个孤零零的高点，
            // 只要离唯一邻居足够远、自己又很短，就该归到邻居那条线上。
            const bothFar = beforeMedian !== null && afterMedian !== null
                && beforeGap >= OUTLIER_MIN_SEMITONES && afterGap >= OUTLIER_MIN_SEMITONES;
            const oneSideFar = (beforeMedian === null || afterMedian === null)
                && Math.max(beforeGap, afterGap) >= 12 && duration <= 0.4;
            if (bothFar && (Math.abs(beforeMedian! - afterMedian!) <= OUTLIER_CONTEXT_SPREAD
                || Math.min(beforeGap, afterGap) >= 12) || oneSideFar) {
                run.forEach((index) => {
                    fixed[index].midi = contextMedian + (fixed[index].midi - runMedian);
                });
            }
        }
        i = end + 1;
    }
    return mergeAdjacentNotes(fixed);
};

/** 找覆盖某个时刻的音符；起音点允许 ±0.12 s 的抢拍/拖拍容差。 */
export const noteAt = (notes: readonly GuideNote[], timeSec: number): GuideNote | null => {
    for (let i = notes.length - 1; i >= 0; i -= 1) {
        const note = notes[i];
        if (timeSec >= note.start - 0.12 && timeSec <= note.end + 0.12) return note;
    }
    return null;
};
