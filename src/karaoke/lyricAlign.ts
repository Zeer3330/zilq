import { buildWordGraphemeTimings } from '../utils/lyrics/graphemeTiming';
import type { Line } from '../types';
import type { KaraokeGuidePitch } from './guidePitchRun';
import { GUIDE_FPS, lyricLinesOf, repairOctaveJumps } from './pitch';

// src/karaoke/lyricAlign.ts
// 逐字对齐与音符谱：把引导音高的帧序列（25 fps 的 midi/clarity/energy）切成一个个音符，
// 再按行把歌词字与音符做 DTW 对齐，得到「每个字从哪一秒唱到哪一秒」和「每个字落在哪个音上」。
// 纯函数，不碰 Web Audio；没有音符或行内对不上时原样退回行级时间（功能不回归）。

/** 一个音符：从引导音高切出来的稳定游程。 */
export type NoteSpan = { start: number; end: number; midi: number };

export type CharTiming = { char: string; start: number; end: number };

export type AlignedChar = CharTiming & { midi: number | null };

/**
 * 一首歌的音符谱（分析缓存 `karaoke_notes_v1_<trackKey>`）：
 * `notes` 是全曲音符，`chars` 是正文歌词的逐字时间与所在音符。
 */
export type KaraokeNoteScore = {
    version: 1;
    fps: number;
    notes: NoteSpan[];
    chars: Array<{ line: number; char: string; start: number; end: number; midi: number | null }>;
};

/** 一段音高游程至少这么长才算音符（60 ms；25 fps 下取 2 帧）。 */
const MIN_NOTE_SEC = 0.06;
/** 同一个音内部 ±1.5 个半音算抖动，超过就当换了一个音。 */
const NOTE_STEP_SPLIT = 1.5;
/** 一帧以内的检测空洞并进同一个音。 */
const NOTE_GAP_FRAMES = 1;
/** 能量门限相对「有声帧中位能量」的比例：伴奏串轨的双音会被挡掉。 */
const ENERGY_FLOOR_RATIO = 0.25;

const medianOf = (values: number[]): number => {
    if (values.length === 0) return 0;
    const sorted = [...values].sort((a, b) => a - b);
    return sorted[sorted.length >> 1];
};

/**
 * 帧序列 → 音符。先做帧级八度修复（拿副本，不改调用方的数组），再按稳定音高游程切段；
 * 每段取帧中位数作音高。有 energy 时用「有声帧中位能量的 25%」挡住低能量串轨。
 */
export const segmentNotes = (
    midi: Float32Array,
    clarity: Float32Array,
    energy: Float32Array | undefined,
    fps = GUIDE_FPS,
): NoteSpan[] => {
    const frames = Math.min(midi.length, clarity.length);
    if (frames === 0) return [];
    const repaired = midi.slice(0, frames);
    repairOctaveJumps(repaired, clarity, fps);

    const voicedEnergies: number[] = [];
    for (let frame = 0; frame < frames; frame += 1) {
        if (clarity[frame] > 0.45 && repaired[frame] > 0 && energy && energy[frame] > 0) {
            voicedEnergies.push(energy[frame]);
        }
    }
    const floor = energy ? Math.max(0.01, medianOf(voicedEnergies) * ENERGY_FLOOR_RATIO) : 0;
    const voiced = (frame: number): boolean => clarity[frame] > 0.45 && repaired[frame] > 0
        && (!energy || energy[frame] >= floor);

    const notes: NoteSpan[] = [];
    let start = -1;
    let gap = 0;
    let lastMidi = 0;
    let values: number[] = [];
    const flush = (endFrame: number) => {
        if (start >= 0 && values.length >= Math.max(2, Math.ceil(MIN_NOTE_SEC * fps))) {
            notes.push({
                start: start / fps,
                end: endFrame / fps,
                midi: medianOf(values),
            });
        }
        start = -1;
        gap = 0;
        lastMidi = 0;
        values = [];
    };

    for (let frame = 0; frame < frames; frame += 1) {
        if (!voiced(frame)) {
            gap += 1;
            if (gap > NOTE_GAP_FRAMES) flush(frame - gap + 1);
            continue;
        }
        const value = repaired[frame];
        if (start >= 0 && Math.abs(value - lastMidi) > NOTE_STEP_SPLIT) flush(frame);
        if (start < 0) start = frame;
        gap = 0;
        lastMidi = value;
        values.push(value);
    }
    flush(frames);
    return notes;
};

/** 一个字相对一个音符的代价：中心时间差（按 300 ms 归一）+ 起点差的一半。 */
const dtwCost = (char: CharTiming, note: NoteSpan): number => {
    const charCenter = (char.start + char.end) / 2;
    const noteCenter = (note.start + note.end) / 2;
    return Math.abs(charCenter - noteCenter) / 0.3 + Math.abs(char.start - note.start) / 0.5;
};

/**
 * 行内字与音符的 DTW：`cost` 只用时间（行内没唱的字与音符数不等时靠重复列/行吸收）。
 * 对齐后把同一个音符上的连续几个字按它们原本的时长比例摊在音符区间里 ——
 * 这样拖腔时字会跟着音走，而不是挤在音符开头。
 */
export const alignCharsToNotes = (
    chars: readonly CharTiming[],
    notes: readonly NoteSpan[],
): AlignedChar[] => {
    if (chars.length === 0) return [];
    if (notes.length === 0) return chars.map(char => ({ ...char, midi: null }));
    const rows = chars.length;
    const cols = notes.length;
    const inf = Number.POSITIVE_INFINITY;
    const cost: number[][] = Array.from({ length: rows }, () => new Array<number>(cols).fill(0));
    const sum: number[][] = Array.from({ length: rows }, () => new Array<number>(cols).fill(inf));

    for (let i = 0; i < rows; i += 1) {
        for (let j = 0; j < cols; j += 1) {
            cost[i][j] = dtwCost(chars[i], notes[j]);
            const previous = Math.min(
                i > 0 ? sum[i - 1][j] : inf,
                i > 0 && j > 0 ? sum[i - 1][j - 1] : (i === 0 && j === 0 ? 0 : inf),
                j > 0 ? sum[i][j - 1] : inf,
            );
            sum[i][j] = cost[i][j] + (previous === inf ? 0 : previous);
        }
    }

    // 回溯：每个字落到一个音符上；同一音符上的字保持原顺序。
    const assigned = new Array<number>(rows).fill(0);
    let i = rows - 1;
    let j = cols - 1;
    while (i >= 0) {
        assigned[i] = j;
        if (i === 0) break;
        const diagonal = j > 0 ? sum[i - 1][j - 1] : inf;
        const up = sum[i - 1][j];
        const left = j > 0 ? sum[i][j - 1] : inf;
        if (diagonal <= up && diagonal <= left) { i -= 1; j -= 1; }
        else if (up <= left) i -= 1;
        else j -= 1;
    }

    const out = new Array<AlignedChar>(rows);
    let cursor = 0;
    while (cursor < rows) {
        const noteIndex = assigned[cursor];
        const note = notes[noteIndex] ?? notes[notes.length - 1];
        const group: number[] = [];
        while (cursor + group.length < rows && assigned[cursor + group.length] === noteIndex) {
            group.push(cursor + group.length);
        }
        const weights = group.map(index => Math.max(0.02, chars[index].end - chars[index].start));
        const total = weights.reduce((acc, value) => acc + value, 0);
        let at = note.start;
        group.forEach((index, position) => {
            const span = (note.end - note.start) * (weights[position] / total);
            out[index] = { char: chars[index].char, start: at, end: at + span, midi: note.midi };
            at += span;
        });
        cursor += group.length;
    }
    return out;
};

/** 某一时刻落在哪个音上；不在任何音符内返回 null。 */
const noteAtTime = (notes: readonly NoteSpan[], timeSec: number): NoteSpan | null => {
    for (const note of notes) {
        if (timeSec >= note.start && timeSec <= note.end) return note;
    }
    return null;
};

const gracems = (line: Line): CharTiming[] => line.words
    .flatMap(word => buildWordGraphemeTimings(word))
    .map(item => ({ char: item.char, start: item.startTime, end: item.endTime }));

/**
 * 全曲音符谱：音符来自整首（跨行的长音不会被行边界切碎），逐字对齐按行做（行内字与音符做 DTW）。
 * 没有引导音高、或分不出任何音符时返回 null，调用方退回行级时间。
 */
export const buildKaraokeNoteScore = (
    guide: KaraokeGuidePitch | null | undefined,
    lines: readonly Line[],
    fps = GUIDE_FPS,
): KaraokeNoteScore | null => {
    if (!guide || lines.length === 0) return null;
    const notes = segmentNotes(guide.midi, guide.clarity, guide.energy, fps);
    if (notes.length === 0) return null;
    const chars: KaraokeNoteScore['chars'] = [];
    lyricLinesOf(lines).forEach(({ line, index }) => {
        const graphemes = gracems(line);
        if (graphemes.length === 0) return;
        const windowFrom = line.startTime - 0.2;
        const windowTo = line.endTime + 0.2;
        const lineNotes = notes.filter(note => note.end >= windowFrom && note.start <= windowTo);
        // 行内没有音符就是纯音乐/漏检：保留原行级时间，音高标 null。
        const aligned = lineNotes.length > 0
            ? alignCharsToNotes(graphemes, lineNotes)
            : graphemes.map(char => ({ ...char, midi: null }));
        aligned.forEach((item) => {
            // 对齐后的区间可能被拉到行外一点点：夹回原行，歌词高亮不该跑到隔壁行。
            const start = Math.max(line.startTime, Math.min(line.endTime, item.start));
            const end = Math.max(start, Math.min(line.endTime, item.end));
            chars.push({
                line: index,
                char: item.char,
                start,
                end,
                midi: item.midi ?? noteAtTime(lineNotes, (item.start + item.end) / 2)?.midi ?? null,
            });
        });
    });
    return { version: 1, fps, notes, chars };
};

/** 某一行的逐字时间（顺序与 `buildWordGraphemeTimings` 一致）；没有该行的谱时返回 null。 */
export const noteScoreCharsOfLine = (
    score: KaraokeNoteScore | null,
    lineIndex: number,
): CharTiming[] | null => {
    if (!score) return null;
    const chars = score.chars.filter(item => item.line === lineIndex);
    return chars.length > 0 ? chars.map(({ char, start, end }) => ({ char, start, end })) : null;
};

/** 评分/画带用的目标音符：没有音符谱时退回调用方给的引导带。 */
export const noteScoreTargets = (
    score: KaraokeNoteScore | null,
    fallback: readonly NoteSpan[],
): readonly NoteSpan[] => (score && score.notes.length > 0 ? score.notes : fallback);
