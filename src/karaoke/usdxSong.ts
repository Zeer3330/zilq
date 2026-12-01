import type { Line, Word } from '../types';

// src/karaoke/usdxSong.ts
// UltraStar / USDX song.txt 解析：只取评分需要的歌词时间、参考音高和元信息。
// USDX 的 beat 是 1/4 拍（120 BPM 时一格 125 ms），pitch 是 MIDI 音高，-1 是换行标记。

export type UsdxSong = {
    title: string;
    artist: string;
    bpm: number;
    gapSec: number;
    lines: Line[];
    referenceNotes: Array<{ start: number; end: number; midi: number }>;
};

/** USDX 的 pitch 是相对 C4 的半音数；内部一律用 MIDI，C4 = 60。 */
const USDX_BASE_MIDI = 60;

const NOTE_LINE = /^\s*(-?\d+)\s+(-?\d+)\s+(-?\d+)\s*(.*)$/;
/** USDX 换行行是 `- start end`，不是音符行里的负 pitch。 */
const LINE_BREAK = /^\s*-\s+\d+\s+\d+\s*$/;

export const parseUsdxSong = (source: string): UsdxSong => {
    const headers = new Map<string, string>();
    const entries: Array<{ startBeat: number; endBeat: number; pitch: number; text: string; lineStart: boolean }> = [];
    source.split(/\r?\n/).forEach((raw) => {
        const line = raw.trim();
        if (!line) return;
        if (line.startsWith('#')) {
            const match = /^#([^:]+):(.*)$/.exec(line);
            if (match) headers.set(match[1].trim().toUpperCase(), match[2].trim());
            return;
        }
        if (line.startsWith('//')) return;
        if (LINE_BREAK.test(line)) {
            entries.push({ startBeat: -1, endBeat: 0, pitch: 0, text: '', lineStart: false });
            return;
        }
        const lineStart = line.startsWith(':');
        const normalized = line.replace(/^[:*F]+\s*/, '');
        const match = NOTE_LINE.exec(normalized);
        if (!match) return;
        entries.push({
            startBeat: Number(match[1]),
            endBeat: Number(match[2]),
            pitch: Number(match[3]),
            text: (match[4] ?? '').trim(),
            lineStart,
        });
    });

    const bpm = Number(headers.get('BPM') ?? 120) || 120;
    // USDX 的 GAP 是毫秒（可为负），不是秒。Code Monkey 的 675 实际是 0.675 s。
    const gapSec = (Number(headers.get('GAP') ?? 0) || 0) / 1000;
    const beatSec = 60 / bpm / 4;
    const toSec = (beat: number) => gapSec + beat * beatSec;

    const lines: Line[] = [];
    const referenceNotes: UsdxSong['referenceNotes'] = [];
    let words: Word[] = [];
    const flush = () => {
        if (words.length === 0) return;
        lines.push({
            words,
            startTime: words[0].startTime,
            endTime: words[words.length - 1].endTime,
            fullText: words.map(word => word.text).join(''),
        });
        words = [];
    };

    entries.forEach((entry) => {
        if (entry.startBeat < 0) { flush(); return; }
        if (entry.lineStart && words.length > 0) flush();
        if (!entry.text) return;
        const start = toSec(entry.startBeat);
        const end = toSec(entry.startBeat + entry.endBeat);
        // `~` 是上一个字的延续音节：仍是一条参考音，但不再生成新歌词字。
        if (entry.text === '~' && words.length > 0) {
            words[words.length - 1].endTime = end;
        } else {
            words.push({ text: entry.text, startTime: start, endTime: end });
        }
        referenceNotes.push({ start, end, midi: USDX_BASE_MIDI + entry.pitch });
    });
    flush();

    return {
        title: headers.get('TITLE') ?? '',
        artist: headers.get('ARTIST') ?? '',
        bpm,
        gapSec,
        lines,
        referenceNotes,
    };
};
