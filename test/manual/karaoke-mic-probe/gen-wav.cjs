// 生成一段类人声测试音（谐波 + 音节包络 + 气声），供 Chromium fake audio capture 使用
const fs = require('fs');
const path = require('path');

const SR = 48000;
const DUR = 10;
const N = SR * DUR;
const data = new Float32Array(N);

// 固定随机序列，保证每次跑同一段声音
let seed = 20261129;
const rnd = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
};

// 音节划分：响 0.32s + 静 0.12s 交替，模拟唱歌的换气
let t = 0;
const syllables = [];
while (t < DUR) {
    const on = 0.28 + rnd() * 0.16;
    const off = 0.08 + rnd() * 0.14;
    syllables.push({ start: t, on });
    t += on + off;
}

const syllAt = (time) => {
    for (const s of syllables) {
        if (time >= s.start && time < s.start + s.on) return (time - s.start) / s.on;
    }
    return -1;
};

// 谐波叠加：基频 110~180Hz 慢速滑动 + 颤音
let phase = 0;
for (let i = 0; i < N; i++) {
    const time = i / SR;
    const pos = syllAt(time);
    let v = 0;
    if (pos >= 0) {
        // 音节内 attack 8ms / release 40ms 的包络
        const env = Math.min(1, pos / 0.06) * Math.min(1, (1 - pos) / 0.16);
        const f0 = 138 + 26 * Math.sin(2 * Math.PI * 0.31 * time) + 3.2 * Math.sin(2 * Math.PI * 5.4 * time);
        phase += (2 * Math.PI * f0) / SR;
        for (let h = 1; h <= 14; h++) {
            v += Math.sin(phase * h) / Math.pow(h, 1.25);
        }
        v *= env * 0.24;
        // 气声成分
        v += (rnd() * 2 - 1) * 0.012 * env;
    } else {
        // 换气时的底噪
        v = (rnd() * 2 - 1) * 0.0016;
    }
    data[i] = Math.max(-1, Math.min(1, v));
}

// 写 16bit PCM 单声道 WAV
const bytes = Buffer.alloc(44 + N * 2);
bytes.write('RIFF', 0);
bytes.writeUInt32LE(36 + N * 2, 4);
bytes.write('WAVE', 8);
bytes.write('fmt ', 12);
bytes.writeUInt32LE(16, 16);
bytes.writeUInt16LE(1, 20);
bytes.writeUInt16LE(1, 22);
bytes.writeUInt32LE(SR, 24);
bytes.writeUInt32LE(SR * 2, 28);
bytes.writeUInt16LE(2, 32);
bytes.writeUInt16LE(16, 34);
bytes.write('data', 36);
bytes.writeUInt32LE(N * 2, 40);
for (let i = 0; i < N; i++) {
    bytes.writeInt16LE(Math.round(data[i] * 32767), 44 + i * 2);
}

const out = path.join(__dirname, 'voice.wav');
fs.writeFileSync(out, bytes);
console.log(out, bytes.length, 'bytes', syllables.length, 'syllables');
