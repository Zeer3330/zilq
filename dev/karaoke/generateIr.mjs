// dev/karaoke/generateIr.mjs
// 生成 K 歌混响的保底/默认冲激响应（studio 0.8s、hall 1.8s，48kHz 立体声，CC0）。
// 程序化合成：早期反射抽头 + 指数衰减扩散尾 + 一阶低通高频阻尼，比纯白噪声自然得多。
// 运行：node dev/karaoke/generateIr.mjs  → 写 src/assets/ir/{studio,hall}.wav

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const RATE = 48000;
const OUT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'src', 'assets', 'ir');

/** 确定性 PRNG，保证生成的资产可复现。 */
const makeRandom = (seed) => {
    let state = seed >>> 0;
    return () => {
        state = (state * 1664525 + 1013904223) >>> 0;
        return state / 0x100000000 * 2 - 1;
    };
};

/** 早期反射：几个离散抽头（ms, 增益），左右略错开造宽度。 */
const EARLY = [
    [11, 0.52], [19, 0.44], [27, 0.61], [38, 0.35], [47, 0.48], [56, 0.29], [68, 0.38], [79, 0.22],
];

const generate = (seconds, seed, damping) => {
    const frames = Math.round(seconds * RATE);
    const left = new Float32Array(frames);
    const right = new Float32Array(frames);
    const random = makeRandom(seed);

    // 扩散尾：指数衰减的噪声，每声道独立，逐采样一阶低通做高频阻尼（远处反射更闷）。
    let lpL = 0;
    let lpR = 0;
    for (let i = 0; i < frames; i += 1) {
        const envelope = Math.pow(1 - i / frames, 2.4);
        lpL += damping * (random() - lpL);
        lpR += damping * (random() - lpR);
        left[i] = lpL * envelope;
        right[i] = lpR * envelope;
    }
    // 早期反射叠在扩散尾上，左右抽头错开几毫秒。
    EARLY.forEach(([ms, gain], index) => {
        const spread = index % 2 === 0 ? -0.6 : 0.6;
        const atL = Math.round((ms + spread) / 1000 * RATE);
        const atR = Math.round((ms - spread) / 1000 * RATE);
        if (atL < frames) left[atL] += gain;
        if (atR < frames) right[atR] += gain;
    });
    // 归一化到峰值 ~0.7，避免 convolver 增益过大。
    let peak = 0;
    for (let i = 0; i < frames; i += 1) peak = Math.max(peak, Math.abs(left[i]), Math.abs(right[i]));
    const scale = peak > 0 ? 0.7 / peak : 1;
    for (let i = 0; i < frames; i += 1) { left[i] *= scale; right[i] *= scale; }
    return { left, right };
};

const writeWav = (path, channels) => {
    const frames = channels[0].length;
    const bytes = 44 + frames * channels.length * 2;
    const view = new DataView(new ArrayBuffer(bytes));
    const text = (offset, value) => { for (let i = 0; i < value.length; i += 1) view.setUint8(offset + i, value.charCodeAt(i)); };
    text(0, 'RIFF'); view.setUint32(4, bytes - 8, true); text(8, 'WAVE'); text(12, 'fmt ');
    view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, channels.length, true);
    view.setUint32(24, RATE, true); view.setUint32(28, RATE * channels.length * 2, true);
    view.setUint16(32, channels.length * 2, true); view.setUint16(34, 16, true);
    text(36, 'data'); view.setUint32(40, frames * channels.length * 2, true);
    let offset = 44;
    for (let i = 0; i < frames; i += 1) {
        for (const channel of channels) {
            const sample = Math.max(-1, Math.min(1, channel[i]));
            view.setInt16(offset, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true);
            offset += 2;
        }
    }
    writeFileSync(path, Buffer.from(view.buffer));
};

mkdirSync(OUT, { recursive: true });
const studio = generate(0.8, 12345, 0.42);
const hall = generate(1.8, 67890, 0.28);
writeWav(join(OUT, 'studio.wav'), [studio.left, studio.right]);
writeWav(join(OUT, 'hall.wav'), [hall.left, hall.right]);
console.log(`[generateIr] wrote studio.wav (${studio.left.length} frames) and hall.wav (${hall.left.length} frames) to ${OUT}`);
