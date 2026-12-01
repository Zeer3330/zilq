// test/manual/usdx_corpus_benchmark.ts
// 真实曲库批量跑分：扫描 UltraStar 歌库目录里的 song.txt / duet.txt，
// 配上同一首歌导出的 guide.json，逐曲生成指标并汇总。
//
// 用法：npm run benchmark:usdx -- <songDir> [guideDir]
//   guideDir 省略时在每首歌的目录里找 guide.json；提供时按 <folderName>.json 找。
// guide.json 格式：{ midi:number[], clarity:number[], energy?:number[], noiseEnergy?:number[] }

import fs from 'node:fs';
import path from 'node:path';

import { buildPitchEnvelope, GUIDE_FPS, type GuideNote } from '../../src/karaoke/pitch';
import {
    falseNotesPerMinute, noteCoverage, octaveErrorRate, rawPitchAccuracy, voicingFalseAlarmRate,
    type NoteEvent,
} from '../../src/karaoke/metrics';
import type { KaraokeGuidePitch } from '../../src/karaoke/guidePitchRun';
import { parseUsdxSong } from '../../src/karaoke/usdxSong';

type GuideJson = { midi: number[]; clarity: number[]; energy?: number[] };

const [songDir, guideDir] = process.argv.slice(2);
if (!songDir) {
    console.error('用法：npm run benchmark:usdx -- <songDir> [guideDir]');
    process.exit(2);
}

const findCharts = (dir: string): string[] => {
    if (!fs.existsSync(dir)) return [];
    const out: string[] = [];
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) out.push(...findCharts(full));
        else if (entry.name === 'song.txt' || entry.name === 'duet.txt') out.push(full);
    }
    return out;
};

const loadGuide = (chartPath: string): KaraokeGuidePitch | null => {
    const folder = path.dirname(chartPath);
    const file = guideDir
        ? path.join(guideDir, `${path.basename(folder)}.json`)
        : path.join(folder, 'guide.json');
    if (!fs.existsSync(file)) return null;
    const raw = JSON.parse(fs.readFileSync(file, 'utf8')) as GuideJson;
    if (!Array.isArray(raw.midi) || !Array.isArray(raw.clarity)) return null;
    return {
        midi: Float32Array.from(raw.midi),
        clarity: Float32Array.from(raw.clarity),
        energy: raw.energy ? Float32Array.from(raw.energy) : undefined,
    };
};

const voicing = (notes: readonly NoteEvent[], frames: number): boolean[] => {
    const out = Array.from({ length: frames }, () => false);
    notes.forEach(({ start, end }) => {
        for (let i = Math.max(0, Math.floor(start * GUIDE_FPS)); i < Math.min(frames, Math.ceil(end * GUIDE_FPS)); i += 1) {
            out[i] = true;
        }
    });
    return out;
};

type Row = { song: string; coverage: number; falsePerMin: number; octave: number; fa: number; rpa: number };

const charts = findCharts(songDir!);
const rows: Row[] = [];
let skipped = 0;
for (const chart of charts) {
    const guide = loadGuide(chart);
    if (!guide) { skipped += 1; continue; }
    const song = parseUsdxSong(fs.readFileSync(chart, 'utf8'));
    const reference: NoteEvent[] = song.referenceNotes;
    const estimated: GuideNote[] = buildPitchEnvelope(guide, song.lines);
    const durationSec = Math.max(song.lines.at(-1)?.endTime ?? 0, reference.at(-1)?.end ?? 0, 1);
    const frames = guide.midi.length;
    const refVoicing = voicing(reference, frames);
    const estVoicing = voicing(estimated, frames);
    const row: Row = {
        song: path.basename(path.dirname(chart)),
        coverage: noteCoverage(reference, estimated),
        falsePerMin: falseNotesPerMinute(reference, estimated, durationSec),
        octave: octaveErrorRate(reference, estimated),
        fa: voicingFalseAlarmRate(refVoicing, estVoicing),
        rpa: rawPitchAccuracy(
            refVoicing.map((active, i) => (active ? reference.find(n => i / GUIDE_FPS >= n.start && i / GUIDE_FPS < n.end)?.midi ?? 0 : 0)),
            estVoicing.map((active, i) => (active ? estimated.find(n => i / GUIDE_FPS >= n.start && i / GUIDE_FPS < n.end)?.midi ?? 0 : 0)),
        ),
    };
    rows.push(row);
}

const mean = (values: number[]) => (values.length ? values.reduce((a, b) => a + b, 0) / values.length : 0);
console.log('song\tcoverage\tfalse/min\toctaveErr\tvoicingFA\tRPA@50');
rows.forEach(row => console.log([
    row.song, row.coverage.toFixed(2), row.falsePerMin.toFixed(1),
    row.octave.toFixed(2), row.fa.toFixed(2), row.rpa.toFixed(2),
].join('\t')));
if (rows.length > 0) {
    console.log([
        '平均', mean(rows.map(r => r.coverage)).toFixed(2),
        mean(rows.map(r => r.falsePerMin)).toFixed(1),
        mean(rows.map(r => r.octave)).toFixed(2),
        mean(rows.map(r => r.fa)).toFixed(2),
        mean(rows.map(r => r.rpa)).toFixed(2),
    ].join('\t'));
}
console.log(`扫描 ${charts.length} 首谱面，跑分 ${rows.length} 首，跳过 ${skipped} 首（缺 guide.json）`);
