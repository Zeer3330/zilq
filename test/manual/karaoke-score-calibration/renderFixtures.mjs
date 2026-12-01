// test/manual/karaoke-score-calibration/renderFixtures.mjs
// 把 fixtures.json 的 24 段音高/能量序列渲染成可听的 16-bit PCM WAV（48 kHz，2 秒）。
// 合成声不是真声，但音高曲线、断句、抖动、气声都来自夹具，足以做「给这一句打多少分」的主观标注。
// 跑法：node test/manual/karaoke-score-calibration/renderFixtures.mjs
// 产物：wav/<fixture-id>.wav + wav/play-order.txt（打乱的试听顺序）

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = path.dirname(fileURLToPath(import.meta.url));
const fixtures = JSON.parse(fs.readFileSync(path.join(dir, 'fixtures.json'), 'utf8')).fixtures;
const outDir = path.join(dir, 'wav');
fs.mkdirSync(outDir, { recursive: true });

const RATE = 48000;
const SECONDS = 2;

/** 线性插值取任意时刻的 midi/clarity/energy。 */
const at = (points, t) => {
    let i = 1;
    while (i < points.length - 1 && points[i].t < t) i += 1;
    const a = points[i - 1];
    const b = points[i];
    const k = b.t === a.t ? 0 : Math.max(0, Math.min(1, (t - a.t) / (b.t - a.t)));
    return {
        midi: a.midi + (b.midi - a.midi) * k,
        clarity: a.clarity + (b.clarity - a.clarity) * k,
        energy: a.energy + (b.energy - a.energy) * k,
    };
};

/** 确定性伪随机，避免同一夹具两次渲染听起来不一样。 */
const noise = (() => {
    let seed = 20261130;
    return () => {
        seed = (seed * 1664525 + 1013904223) >>> 0;
        return seed / 0xffffffff * 2 - 1;
    };
})();

const writeWav = (file, mono) => {
    const data = Buffer.alloc(mono.length * 2);
    mono.forEach((value, i) => data.writeInt16LE(Math.round(Math.max(-1, Math.min(1, value)) * 32767), i * 2));
    const header = Buffer.alloc(44);
    header.write('RIFF', 0);
    header.writeUInt32LE(36 + data.length, 4);
    header.write('WAVE', 8);
    header.write('fmt ', 12);
    header.writeUInt32LE(16, 16);
    header.writeUInt16LE(1, 20);
    header.writeUInt16LE(1, 22);
    header.writeUInt32LE(RATE, 24);
    header.writeUInt32LE(RATE * 2, 28);
    header.writeUInt16LE(2, 32);
    header.writeUInt16LE(16, 34);
    header.write('data', 36);
    header.writeUInt32LE(data.length, 40);
    fs.writeFileSync(file, Buffer.concat([header, data]));
};

const render = (fixture) => {
    const frames = RATE * SECONDS;
    const out = new Float32Array(frames);
    let phase = 0;
    for (let i = 0; i < frames; i += 1) {
        const t = i / RATE;
        const { midi, clarity, energy } = at(fixture.points, t);
        const freq = 440 * Math.pow(2, (midi - 69) / 12);
        phase += 2 * Math.PI * freq / RATE;
        // 基频 + 两个弱谐波，比纯正弦更像人声；clarity 低时掺进气声噪声。
        const voiced = Math.sin(phase) + 0.32 * Math.sin(phase * 2) + 0.12 * Math.sin(phase * 3);
        const breath = noise() * (1 - clarity) * 0.9;
        const envelope = Math.max(0, Math.min(1, energy));
        out[i] = (voiced * clarity + breath) * envelope * 0.22;
    }
    return out;
};

for (const fixture of fixtures) {
    writeWav(path.join(outDir, `${fixture.id}.wav`), render(fixture));
}

// 试听顺序打乱，标注时不要看 machine.score。
const shuffled = [...fixtures.map(fixture => fixture.id)];
for (let i = shuffled.length - 1; i > 0; i -= 1) {
    const j = Math.floor(noise() * (i + 1));
    [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
}
fs.writeFileSync(path.join(outDir, 'play-order.txt'), shuffled.join('\n') + '\n');
console.log(`rendered ${fixtures.length} clips to ${outDir}`);
