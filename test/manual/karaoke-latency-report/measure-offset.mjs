// test/manual/karaoke-latency-report/measure-offset.mjs
// 成品偏移的端到端离线测量：用应用自己的模块（latencyCalibration / autoAlign / vocalTimeline）
// 跑「采集有延迟 → 校准得 D̂ → buildVocalTrack 平移 → 自动对齐补残差」这条真实链路，
// 再看成品里人声相对原唱还差多少毫秒。
//
// 测的不是理想脉冲：时延取亚毫秒小数（含插值），带 ±0.02% 采样时钟漂移、短混响尾与底噪，
// 每句基频随机——否则周期信号会让相关峰必然落在整数毫秒上，测出来全是 0，没有信息量。
// 跑法：node --experimental-strip-types test/manual/karaoke-latency-report/measure-offset.mjs

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const load = relative => import(pathToFileURL(path.join(root, relative)).href);
const { makeClickTrain, estimateOffsetMs } = await load('src/karaoke/monitor/latencyCalibration.ts');
const { estimateAlignment } = await load('src/karaoke/record/autoAlign.ts');
const { buildVocalTrack } = await load('src/karaoke/record/vocalTimeline.ts');

const RATE = 48000;
const SECONDS = 40;
const HOP_S = 0.5;

/** 可复现的伪随机（LCG）。 */
const rng = (seed) => {
    let state = seed >>> 0;
    return () => {
        state = (state * 1664525 + 1013904223) >>> 0;
        return state / 0xffffffff;
    };
};

/** 唱句：0.5 s 起音、250 ms 长，谐波 + 音节包络 + 气声；每句基频不同，相关峰才唯一。 */
const makeVocal = (seed = 7) => {
    const out = new Float32Array(RATE * SECONDS);
    const random = rng(seed);
    const burst = Math.round(0.25 * RATE);
    let syllable = 0;
    for (let at = 0; at + burst < out.length; at += Math.round(HOP_S * RATE)) {
        const base = 180 + ((syllable * 37) % 140) + 20 * random();
        for (let i = 0; i < burst; i += 1) {
            const env = Math.sin(Math.PI * i / burst) ** 1.5;
            const t = i / RATE;
            const harmonic = Math.sin(2 * Math.PI * base * t)
                + 0.5 * Math.sin(2 * Math.PI * base * 2 * t)
                + 0.25 * Math.sin(2 * Math.PI * base * 3 * t);
            out[at + i] += 0.18 * env * harmonic;
        }
        syllable += 1;
    }
    return out;
};

/** 亚毫秒延迟：线性插值，带小数部分（设备与缓冲不会刚好落在整毫秒上）。 */
const delayBy = (signal, ms) => {
    const shift = ms * RATE / 1000;
    const whole = Math.floor(shift);
    const frac = shift - whole;
    const out = new Float32Array(signal.length + whole + 1);
    for (let i = 0; i < signal.length; i += 1) {
        out[i + whole] += signal[i] * (1 - frac);
        out[i + whole + 1] += signal[i] * frac;
    }
    return out;
};

/** 采样时钟漂移：把采集端按 `ratio` 重采样（1.0002 = 40 s 里多走 8 ms）。 */
const resample = (signal, ratio) => {
    const length = Math.floor(signal.length / ratio);
    const out = new Float32Array(length);
    for (let i = 0; i < length; i += 1) {
        const position = i * ratio;
        const low = Math.floor(position);
        const frac = position - low;
        const a = signal[low] ?? 0;
        const b = signal[low + 1] ?? a;
        out[i] = a + (b - a) * frac;
    }
    return out;
};

/** 短混响：两级一阶 IIR 的拖尾（O(n)，包络在 40 ms 内衰到 −12 dB），模拟房间与耳机漏音回采。 */
const addTail = (signal, seed, levelDb = -12) => {
    const random = rng(seed);
    const tailFrames = Math.round(0.04 * RATE);
    const gain = Math.pow(10, levelDb / 20);
    // 每采样衰减到 exp(-1/τ)，τ 取尾长的 1/4，40 ms 内总共衰到 gain。
    const decay = Math.exp(-4 / tailFrames);
    const out = new Float32Array(signal.length);
    let first = 0;
    let second = 0;
    for (let i = 0; i < signal.length; i += 1) {
        const input = signal[i];
        first = decay * first + input * gain * (0.6 + 0.4 * random());
        second = decay * second + first * 0.5;
        out[i] = input + second;
    }
    return out;
};

const addNoise = (signal, db, seed) => {
    const random = rng(seed);
    const amp = Math.pow(10, db / 20);
    const out = new Float32Array(signal.length);
    for (let i = 0; i < signal.length; i += 1) out[i] = signal[i] + (random() - 0.5) * 2 * amp;
    return out;
};

/** 人声按 1024 采样一块、块首帧号记录，和录音器的存法一致。 */
const chunksOf = (signal, size = 1024) => {
    const chunks = [];
    for (let at = 0; at + size <= signal.length; at += size) {
        const data = new Int16Array(size);
        for (let i = 0; i < size; i += 1) {
            const v = Math.max(-1, Math.min(1, signal[at + i]));
            data[i] = v < 0 ? v * 0x8000 : v * 0x7fff;
        }
        chunks.push({ from: at, data });
    }
    return chunks;
};

const lines = Array.from({ length: Math.floor(SECONDS / 4) }, (_, i) => ({ index: i, start: i * 4, end: i * 4 + 4 }));

/**
 * 残差口径：1 ms 包络上的皮尔逊互相关，±100 ms 内取峰并做抛物线插值（分辨率 ≈0.1 ms）。
 * 不用 estimateOffsetMs：它带「峰不够尖就返回 null」的判定，用在唱句这种连续信号上会直接拒绝回答；
 * 这里要的是「到底差多少」，不设拒绝。
 */
const residualOf = (signal, reference) => {
    const hop = Math.round(RATE / 1000);
    const envelopeOf = (input) => {
        const frames = Math.floor(input.length / hop);
        const env = new Float32Array(frames);
        for (let frame = 0; frame < frames; frame += 1) {
            let power = 0;
            for (let i = 0; i < hop; i += 1) {
                const v = input[frame * hop + i] ?? 0;
                power += v * v;
            }
            env[frame] = Math.sqrt(power / hop);
        }
        return env;
    };
    const a = envelopeOf(signal);
    const b = envelopeOf(reference);
    const maxLag = 100;
    const scores = [];
    for (let lag = -maxLag; lag <= maxLag; lag += 1) {
        let sumA = 0;
        let sumB = 0;
        let count = 0;
        for (let i = 0; i < a.length; i += 1) {
            const j = i + lag;
            if (j < 0 || j >= b.length) continue;
            sumA += a[i];
            sumB += b[j];
            count += 1;
        }
        if (count < 100) { scores.push({ lag, score: -Infinity }); continue; }
        const meanA = sumA / count;
        const meanB = sumB / count;
        let dot = 0;
        let powerA = 0;
        let powerB = 0;
        for (let i = 0; i < a.length; i += 1) {
            const j = i + lag;
            if (j < 0 || j >= b.length) continue;
            const da = a[i] - meanA;
            const db = b[j] - meanB;
            dot += da * db;
            powerA += da * da;
            powerB += db * db;
        }
        scores.push({ lag, score: powerA > 1e-12 && powerB > 1e-12 ? dot / Math.sqrt(powerA * powerB) : -Infinity });
    }
    let best = scores[0];
    for (const item of scores) if (item.score > best.score) best = item;
    const at = scores.findIndex(item => item.lag === best.lag);
    const left = scores[at - 1]?.score ?? best.score;
    const right = scores[at + 1]?.score ?? best.score;
    const denom = left - 2 * best.score + right;
    const raw = Math.abs(denom) > 1e-9 ? 0.5 * (left - right) / denom : 0;
    const delta = Number.isFinite(raw) ? Math.max(-1, Math.min(1, raw)) : 0;
    return Number(((best.lag + delta)).toFixed(2));
};

const summarize = (values) => {
    if (!values.length) return null;
    const list = [...values].sort((a, b) => a - b);
    const mean = list.reduce((sum, v) => sum + v, 0) / list.length;
    const variance = list.reduce((sum, v) => sum + (v - mean) ** 2, 0) / list.length;
    const abs = list.map(v => Math.abs(v)).sort((a, b) => a - b);
    return {
        meanMs: Number(mean.toFixed(2)),
        sdMs: Number(Math.sqrt(variance).toFixed(2)),
        absMaxMs: Number(abs[abs.length - 1].toFixed(2)),
        p95AbsMs: Number(abs[Math.min(abs.length - 1, Math.floor(abs.length * 0.95))].toFixed(2)),
        n: list.length,
    };
};

const clean = makeVocal();
const clickRef = makeClickTrain(RATE, 6, 0.25);

const calibrations = [];
const residualsCalibrated = [];
const residualsAligned = [];
const rows = [];

// 真机 2026-11-30 实测：共享档 outputLatency 42 ms + 麦克风采集 10 ms ≈ 52 ms 往返；
// 独占档实测反而 128 ms。覆盖从很紧的档到蓝牙外放的区间，看链路在各档下还剩多少偏移。
for (const delayMs of [20.4, 32.7, 52.3, 80.6, 120.2, 180.9, 260.5]) {
    for (const snrDb of [-40, -30, -20]) {
        const perScenario = { delayMs, snrDb, calibrated: [], aligned: [], calibrationError: [] };
        for (let trial = 0; trial < 3; trial += 1) {
            const seed = 1000 + trial * 17 + Math.round(delayMs) + Math.round(-snrDb);
            const drift = 1 + (trial - 1) * 0.0002; // ±0.02% 时钟漂移
            const captured = addNoise(
                resample(addTail(delayBy(clean, delayMs), seed + 3), drift),
                snrDb,
                seed,
            );

            // ① 校准：录回的脉冲串里估往返延迟（真机里这一步就是「校准」按钮做的事）。
            const loopback = addNoise(delayBy(clickRef, delayMs), snrDb + 10, seed + 5);
            const measured = estimateOffsetMs(loopback, clickRef, RATE);
            if (measured === null) continue;
            calibrations.push(measured - delayMs);
            perScenario.calibrationError.push(measured - delayMs);

            // ② 成品：按校准值把采集到的人声挪回歌曲时间。
            const chunks = chunksOf(captured);
            const build = shiftSec => buildVocalTrack({
                chunks,
                anchors: [{ frame: 0, songSec: 0 }],
                trims: [],
                durationSec: SECONDS,
                sourceRate: RATE,
                rate: RATE,
                shiftSec,
            });
            const track = build(-measured / 1000);
            const residual = residualOf(track, clean);
            residualsCalibrated.push(residual);
            perScenario.calibrated.push(residual);

            // ③ 自动对齐：整曲 + 逐句残差，按整曲偏移平移后看还剩多少。
            const align = estimateAlignment(track, clean, RATE, lines);
            if (align) {
                const shifted = build((-measured - align.globalMs) / 1000);
                residualsAligned.push(residualOf(shifted, clean));
                perScenario.aligned.push(residualOf(shifted, clean));
            }
        }
        rows.push({
            delayMs,
            snrDb,
            calibrationErrorMs: summarize(perScenario.calibrationError),
            productOffsetAfterCalibrationMs: summarize(perScenario.calibrated),
            productOffsetAfterAutoAlignMs: summarize(perScenario.aligned),
        });
    }
}

const report = {
    generatedAt: new Date().toISOString(),
    rate: RATE,
    resolution: '1 ms（estimateOffsetMs 的包络 hop；残差为 0 表示低于该分辨率，不是亚毫秒）',
    scenarios: {
        delaysMs: [20.4, 32.7, 52.3, 80.6, 120.2, 180.9, 260.5],
        snrDb: [-40, -30, -20],
        trials: 3,
        clockDrift: '±0.02%（40 s 内最多 8 ms 漂移，单一整曲平移补不掉）',
        roomTail: '-12 dB / 40 ms（两级一阶 IIR 拖尾）',
    },
    driftWanderMs: Number((Math.abs(0.0002) * SECONDS * 1000 / 2).toFixed(2)),
    calibrationErrorMs: summarize(calibrations),
    productOffsetAfterCalibrationMs: summarize(residualsCalibrated),
    productOffsetAfterAutoAlignMs: summarize(residualsAligned),
    rows,
};
const outPath = path.join(root, 'docs/karaoke-latency-measurements.json');
fs.writeFileSync(outPath, JSON.stringify(report, null, 2));
console.log(JSON.stringify({
    calibrationErrorMs: report.calibrationErrorMs,
    productOffsetAfterCalibrationMs: report.productOffsetAfterCalibrationMs,
    productOffsetAfterAutoAlignMs: report.productOffsetAfterAutoAlignMs,
}, null, 2));
console.log(rows.map(row => `delay ${row.delayMs}ms snr ${row.snrDb}dB  calErr ${row.calibrationErrorMs?.meanMs ?? '-'}ms  afterCal ${row.productOffsetAfterCalibrationMs?.meanMs ?? '-'} ±${row.productOffsetAfterCalibrationMs?.sdMs ?? '-'}  afterAlign ${row.productOffsetAfterAutoAlignMs?.meanMs ?? '-'} ±${row.productOffsetAfterAutoAlignMs?.sdMs ?? '-'}`).join('\n'));
