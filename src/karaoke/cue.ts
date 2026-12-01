import type { Line } from '../types';
import type { GuideNote } from './pitch';
import { isInterludeLine } from '../utils/lyrics/parserCore';
import { createStaffCreditMatcher } from '../utils/lyrics/staffCredits';
import { firstCharStartOf } from './seekToLyric';

// src/karaoke/cue.ts
// 两件相关但不同的事：
// 1. 起唱提示（`cuePointsOf` / `cueAt`）：一句歌词前 3 秒显示 3 / 2 / 1。
//    只看引导音准图 —— 这一行首音的起点，与它前面最近一个引导音的终点相差
//    超过 10 秒才提示：间奏、长过门之后才值得提醒，正常句间换气不提示。
//    首句也算：以歌曲 0 秒为上一个终点，前奏超过 10 秒才提示。
//    整首读不到引导音准（没有原唱分轨）时不提示：没有图就没有可跟的起唱点。
// 2. 段落编号（`sectionStartsOf`）：面板上的「段落 1/3」用它数段落，口径仍是
//    「原唱停过一段」的旧判断，和起唱提示不是同一件事，不要合并。
//
// 行下标在换歌时算一次，逐帧只查这几个下标：
// 每次 tick 都扫一遍全部歌词和整条音高带，会在唱得正热闹的时候白烧 CPU。

const staffCredit = createStaffCreditMatcher();

/** 与上一句之间原唱停了这么久，就把这一句当成一段的开始（只用于段落编号）。 */
const SECTION_SILENCE_SEC = 1.6;
/** 只看歌词首字也能判段：上一行末字到这一行首字超过这么久，就是新段落。 */
const SECTION_GAP_SEC = 2.4;

/** 上一句尾音到这一句首音之间空这么久，才值得提醒起唱。 */
const CUE_NOTE_GAP_SEC = 10;

/** 提示显示多久：起唱前 3 秒开始倒数。 */
export const CUE_LEAD_SEC = 3;

export type KaraokeCue = {
    /** 要起唱的那一句。 */
    lineIndex: number;
    /** 还剩几秒：3、2、1。 */
    secondsLeft: number;
};

/** envelope 在 [from, to] 里有没有音符（notes 按 start 排序）。 */
const hasNoteBetween = (envelope: readonly GuideNote[], from: number, to: number): boolean => {
    for (let i = 0; i < envelope.length; i += 1) {
        const note = envelope[i];
        if (note.end <= from) continue;
        if (note.start >= to) return false;
        return true;
    }
    return false;
};

/**
 * 这一句是不是一段的第一句（只用于段落编号）。开场第一行不算（那里常是歌名与署名行），
 * 间奏行、署名行也不算；其余看与上一句之间原唱有没有真的停过。
 */
export const isSectionStart = (
    lines: readonly Line[],
    envelope: readonly GuideNote[],
    index: number,
): boolean => {
    if (index <= 0) return false;
    const line = lines[index];
    if (!line || isInterludeLine(line) || staffCredit(line)) return false;
    const previous = lines[index - 1];
    if (!previous) return false;
    // 间奏行或歌曲信息行之后的第一句正文，就是一段的开始。
    if (isInterludeLine(previous) || staffCredit(previous)) return true;
    const firstStart = firstCharStartOf(line);
    const previousEnd = previous.words.at(-1)?.endTime ?? previous.endTime;
    const gap = firstStart - previousEnd;
    if (gap < SECTION_SILENCE_SEC) return false;
    // 有引导音准图时以它为准：间隙里还画着音符就只是长换气，不是新段落。
    if (envelope.length > 0) return !hasNoteBetween(envelope, previousEnd, firstStart);
    // 分轨还没好时退回歌词时间兜底。
    return gap >= SECTION_GAP_SEC;
};

/** 全曲的段落首句下标，按歌词顺序（也就是时间顺序）。按 [lines, envelope] 记忆化。 */
export const sectionStartsOf = (
    lines: readonly Line[],
    envelope: readonly GuideNote[],
): number[] => {
    const starts: number[] = [];
    for (let i = 1; i < lines.length; i += 1) {
        if (isSectionStart(lines, envelope, i)) starts.push(i);
    }
    return starts;
};

export type CuePoint = {
    /** 要起唱的那一句。 */
    lineIndex: number;
    /** 这一行第一个引导音的起点：倒数到这里。 */
    noteStart: number;
};

export type CuePoints = {
    /** 够得着提示的行（有引导音，且与上一句尾音的间隔超过 10 秒），按时间升序。 */
    starts: readonly CuePoint[];
    /** 每一行第一个引导音的起点。跳句强制提示也要有音才提示。 */
    noteStartByLine: ReadonlyMap<number, number>;
};

/**
 * 全曲哪些行该给起唱提示。调用方按 [lines, envelope] 记忆化，不必逐帧重算。
 *
 * 音准带里每个音符都带着它所属的歌词行号，这里按行取首音起点与尾音终点：
 * 中间隔着没有音准的行时，间隔算到再往前最近的一个音，和人的直觉一致。
 * 间奏行整行跳过：那里偶尔有呼吸、和声残留，但没有人要起唱。
 */
export const cuePointsOf = (
    lines: readonly Line[],
    envelope: readonly GuideNote[],
): CuePoints => {
    const starts: CuePoint[] = [];
    const noteStartByLine = new Map<number, number>();
    if (envelope.length === 0) return { starts, noteStartByLine };

    const noteStart = new Map<number, number>();
    const noteEnd = new Map<number, number>();
    for (const note of envelope) {
        if (!Number.isInteger(note.line) || note.line < 0 || note.line >= lines.length) continue;
        const start = noteStart.get(note.line);
        if (start === undefined || note.start < start) noteStart.set(note.line, note.start);
        const end = noteEnd.get(note.line);
        if (end === undefined || note.end > end) noteEnd.set(note.line, note.end);
    }

    // 歌曲开头当作 0 秒的「上一个音结束」：前奏够长，首句也要提示。
    let previousNoteEnd = 0;
    for (let index = 0; index < lines.length; index += 1) {
        const line = lines[index];
        if (!line || isInterludeLine(line)) continue;
        const start = noteStart.get(index);
        if (start === undefined) continue;
        noteStartByLine.set(index, start);
        if (start - previousNoteEnd > CUE_NOTE_GAP_SEC) starts.push({ lineIndex: index, noteStart: start });
        previousNoteEnd = noteEnd.get(index) ?? start;
    }
    return { starts, noteStartByLine };
};

/**
 * 此刻应该显示哪一句的起唱提示，没有就是 null。
 *
 * `onlyIndex` 给预览选句用：那一句只要真有引导音就强制倒数，因为跳转后就落在它的前 3 秒。
 * 没有引导音的行不提示 —— 音准图一片空白、歌词却在倒数，等于让人跟着空气起唱。
 */
export const cueAt = (
    points: CuePoints,
    timeSec: number,
    onlyIndex?: number,
): KaraokeCue | null => {
    if (onlyIndex !== undefined) {
        const noteStart = points.noteStartByLine.get(onlyIndex);
        return noteStart === undefined ? null : cueOf(noteStart, onlyIndex, timeSec);
    }
    for (let i = 0; i < points.starts.length; i += 1) {
        const point = points.starts[i];
        const remaining = point.noteStart - timeSec;
        // 首句按时间排好；再往后都还早，不必看。
        if (remaining > CUE_LEAD_SEC + 0.001) break;
        if (remaining <= 0) continue;
        return cueOf(point.noteStart, point.lineIndex, timeSec);
    }
    return null;
};

const cueOf = (noteStart: number, index: number, timeSec: number): KaraokeCue | null => {
    const remaining = noteStart - timeSec;
    if (remaining <= 0 || remaining > CUE_LEAD_SEC + 0.001) return null;
    // 容差留了 1 ms，向上取整可能多出 4：夹回窗口长度，只许 3/2/1。
    return { lineIndex: index, secondsLeft: Math.min(CUE_LEAD_SEC, Math.max(1, Math.ceil(remaining))) };
};
