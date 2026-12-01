// test/manual/export_guide_from_stems.ts
// 从 dev/stemSplit 导出的四轨 WAV 生成 guide.json，供 benchmark:usdx 使用。
// 帧参数与 guidePitchRun.ts 完全一致：11025 Hz、25 fps、1024 窗。
//
// 用法：npx tsx test/manual/export_guide_from_stems.ts <stemDir> <outJson>

import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

import { detectPitch, GUIDE_FPS, repairOctaveJumps, viterbiDecodeFrames } from '../../src/karaoke/pitch';

const [stemDir, output] = process.argv.slice(2);
if (!stemDir || !output) {
    console.error('用法：npx tsx test/manual/export_guide_from_stems.ts <stemDir> <outJson>');
    process.exit(2);
}

const RATE = 11025;
const HOP = RATE / GUIDE_FPS;
const WINDOW = 1024;

const decode = (file: string): Float32Array => {
    const buffer = execFileSync('ffmpeg', [
        '-v', 'error', '-i', file, '-ac', '1', '-ar', String(RATE), '-f', 'f32le', 'pipe:1',
    ], { maxBuffer: 512 * 1024 * 1024 });
    return new Float32Array(buffer.buffer, buffer.byteOffset, buffer.byteLength / 4);
};

const sources = ['vocals', 'drums', 'bass', 'other'] as const;
const signals = Object.fromEntries(sources.map(source => [source, decode(path.join(stemDir, `${source}.wav`))])) as Record<typeof sources[number], Float32Array>;
const frames = Math.ceil(signals.vocals.length / HOP) + 1;
const midi = new Float32Array(frames);
const clarity = new Float32Array(frames);
const energy = new Float32Array(frames);
const noiseEnergy = new Float32Array(frames);

const rms = (samples: Float32Array, frame: number): number => {
    const start = Math.round(frame * HOP);
    let power = 0;
    for (let i = 0; i < WINDOW; i += 1) {
        const value = samples[start + i] ?? 0;
        power += value * value;
    }
    return Math.sqrt(power / WINDOW);
};

for (let frame = 0; frame < frames; frame += 1) {
    const start = Math.round(frame * HOP);
    const window = new Float32Array(WINDOW);
    for (let i = 0; i < WINDOW; i += 1) window[i] = signals.vocals[start + i] ?? 0;
    const pitch = detectPitch(window, RATE);
    midi[frame] = pitch?.midi ?? 0;
    clarity[frame] = pitch?.clarity ?? 0;
    energy[frame] = rms(signals.vocals, frame);
    const noise = ['drums', 'bass', 'other'] as const;
    let power = 0;
    noise.forEach(source => { power += rms(signals[source], frame) ** 2; });
    noiseEnergy[frame] = Math.sqrt(power / noise.length);
}

const repaired = repairOctaveJumps(midi, clarity, GUIDE_FPS);
const decoded = viterbiDecodeFrames(midi, clarity, GUIDE_FPS, energy);
if (decoded) midi.set(decoded);

fs.writeFileSync(output, JSON.stringify({
    midi: Array.from(midi),
    clarity: Array.from(clarity),
    energy: Array.from(energy),
    noiseEnergy: Array.from(noiseEnergy),
}));
const voiced = Array.from(clarity).filter((level, index) => level > 0.45 && midi[index] > 0).length;
console.log(`${path.basename(stemDir)}: ${frames} 帧，${voiced} 有声帧，八度修复 ${repaired} 帧 → ${output}`);
