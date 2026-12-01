// test/manual/karaoke-score-calibration/ab-objective.mjs
// 听感 A/B 的客观半边：对 docs/karaoke-audio/ 里已有的 wav 对做量化，给出「降噪到底动了什么」的数字证据。
// 主观判断（好不好听）必须由人听，这里只回答可测的部分。
// 跑法：node test/manual/karaoke-score-calibration/ab-objective.mjs

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const audioDir = path.join(root, 'docs/karaoke-audio');

/** 读 PCM16 WAV（导出链与 A/B 素材都是这种）。 */
const readWav = (file) => {
    const buffer = fs.readFileSync(file);
    let at = 12;
    let channels = 1;
    let rate = 48000;
    let bits = 16;
    let dataStart = -1;
    let dataLength = 0;
    while (at + 8 <= buffer.length) {
        const id = buffer.toString('ascii', at, at + 4);
        const size = buffer.readUInt32LE(at + 4);
        if (id === 'fmt ') {
            channels = buffer.readUInt16LE(at + 10);
            rate = buffer.readUInt32LE(at + 12);
            bits = buffer.readUInt16LE(at + 22);
        } else if (id === 'data') {
            dataStart = at + 8;
            dataLength = Math.min(size, buffer.length - dataStart);
        }
        at += 8 + size + (size % 2);
    }
    if (dataStart < 0 || bits !== 16) throw new Error(`unsupported wav: ${file}`);
    const frames = Math.floor(dataLength / (2 * channels));
    const mono = new Float32Array(frames);
    for (let i = 0; i < frames; i += 1) {
        let sum = 0;
        for (let c = 0; c < channels; c += 1) sum += buffer.readInt16LE(dataStart + (i * channels + c) * 2) / 32768;
        mono[i] = sum / channels;
    }
    return { samples: mono, rate, channels };
};

/** 分帧 RMS（20 ms），返回 dBFS 序列。 */
const frameDb = (samples, rate) => {
    const hop = Math.round(0.02 * rate);
    const frames = Math.floor(samples.length / hop);
    const db = new Float32Array(frames);
    for (let f = 0; f < frames; f += 1) {
        let power = 0;
        for (let i = 0; i < hop; i += 1) {
            const v = samples[f * hop + i];
            power += v * v;
        }
        db[f] = 10 * Math.log10(Math.max(1e-12, power / hop));
    }
    return db;
};

const percentile = (values, p) => {
    const sorted = [...values].sort((a, b) => a - b);
    return sorted[Math.min(sorted.length - 1, Math.max(0, Math.floor(sorted.length * p)))];
};

/** 4 kHz 以上能量占比（一阶高通做粗分离，够比较 A/B 之间「咬了」多少齿音/空气声）。 */
const highBandRatio = (samples, rate) => {
    const alpha = Math.exp(-2 * Math.PI * 4000 / rate);
    let previousIn = 0;
    let previousOut = 0;
    let high = 0;
    let total = 0;
    for (let i = 0; i < samples.length; i += 1) {
        const y = alpha * (previousOut + samples[i] - previousIn);
        previousIn = samples[i];
        previousOut = y;
        high += y * y;
        total += samples[i] * samples[i];
    }
    return total > 0 ? high / total : 0;
};

const statsOf = (file) => {
    const { samples, rate, channels } = readWav(file);
    const db = frameDb(samples, rate);
    const active = [...db].filter(value => value > -50);
    let peak = 0;
    for (let i = 0; i < samples.length; i += 1) peak = Math.max(peak, Math.abs(samples[i]));
    return {
        file: path.basename(file),
        seconds: Number((samples.length / rate).toFixed(2)),
        channels,
        peakDb: Number((20 * Math.log10(peak || 1e-9)).toFixed(2)),
        meanDb: Number((active.reduce((sum, v) => sum + v, 0) / Math.max(1, active.length)).toFixed(2)),
        floorDb: Number(percentile(db, 0.1).toFixed(2)),
        p95Db: Number(percentile(db, 0.95).toFixed(2)),
        highBandRatio: Number(highBandRatio(samples, rate).toFixed(4)),
    };
};

const pair = (a, b) => {
    const A = statsOf(path.join(audioDir, a));
    const B = statsOf(path.join(audioDir, b));
    // 逐样本差分：统计量一样不代表内容一样，差值有多大才是「降噪动了多少」。
    const left = readWav(path.join(audioDir, a)).samples;
    const right = readWav(path.join(audioDir, b)).samples;
    const frames = Math.min(left.length, right.length);
    let diffPower = 0;
    let refPower = 0;
    let maxDiff = 0;
    let dot = 0;
    for (let i = 0; i < frames; i += 1) {
        const d = right[i] - left[i];
        diffPower += d * d;
        refPower += left[i] * left[i];
        dot += left[i] * right[i];
        maxDiff = Math.max(maxDiff, Math.abs(d));
    }
    return {
        a: A,
        b: B,
        delta: {
            meanDb: Number((B.meanDb - A.meanDb).toFixed(2)),
            floorDb: Number((B.floorDb - A.floorDb).toFixed(2)),
            highBandRatio: Number((B.highBandRatio - A.highBandRatio).toFixed(4)),
        },
        difference: {
            rmsDb: Number((10 * Math.log10(Math.max(1e-15, diffPower / frames))).toFixed(2)),
            relativeDb: Number((10 * Math.log10(Math.max(1e-15, diffPower / Math.max(1e-15, refPower)))).toFixed(2)),
            maxDb: Number((20 * Math.log10(Math.max(1e-9, maxDiff))).toFixed(2)),
            correlation: Number((dot / Math.sqrt(Math.max(1e-15, refPower * refPower))).toFixed(6)),
        },
    };
};

const report = {
    generatedAt: new Date().toISOString(),
    note: '降噪 A/B 的客观量化；好听与否仍需人耳判断（README §2）',
    denoiseAb: pair('ab-denoise-off.wav', 'ab-denoise-on.wav'),
    removedContent: statsOf(path.join(audioDir, 'removed-by-denoise.wav')),
};
fs.writeFileSync(path.join(root, 'docs/karaoke-ab-objective.json'), JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
