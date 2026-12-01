// 读 loop.json，输出被压帧的绝对电平与时间分布（判断"吞字"是弱音尾还是正常音节）
const fs = require('fs');
const path = require('path');

const file = path.join(__dirname, 'loop.json');
if (!fs.existsSync(file)) {
    console.error('先跑 node loop.cjs；当前缺', file);
    process.exit(1);
}
const j = JSON.parse(fs.readFileSync(file, 'utf8'));
const toDb = (frames) => frames.map(([rms]) => (rms > 1e-7 ? 20 * Math.log10(rms) : -140));
const aec = toDb(j['aec-noloop'].frames);
const raw = toDb(j['raw-noloop'].frames);
const frameMs = 1024 / 48;

const rows = [];
for (let i = 0; i < Math.min(aec.length, raw.length); i += 1) {
    if (raw[i] < -55) continue;
    rows.push({ t: (i * frameMs) / 1000, raw: raw[i], aec: aec[i], delta: aec[i] - raw[i] });
}

const buckets = new Map();
for (const r of rows) {
    const key = Math.floor(r.t);
    if (!buckets.has(key)) buckets.set(key, []);
    buckets.get(key).push(r);
}
console.log(`对齐帧数 ${rows.length}，帧长 ${frameMs.toFixed(1)}ms`);
for (const [sec, list] of buckets) {
    const ds = list.map((r) => r.delta).sort((x, y) => x - y);
    console.log(
        `${sec}s-${sec + 1}s  n=${String(list.length).padStart(3)}`,
        `median ${ds[Math.floor(ds.length / 2)].toFixed(1)}dB`,
        `p10 ${ds[Math.floor(ds.length * 0.1)].toFixed(1)}dB`,
        `min ${ds[0].toFixed(1)}dB`,
    );
}

const eaten = rows.filter((r) => r.delta < -12);
console.log(`\n被压 12dB 以上：${eaten.length} 帧 (${((eaten.length / rows.length) * 100).toFixed(1)}%)`);
for (const r of eaten) {
    console.log(`  ${r.t.toFixed(2)}s  raw ${r.raw.toFixed(1)}  aec ${r.aec.toFixed(1)}  Δ${r.delta.toFixed(1)}`);
}

const voiced = rows.map((r) => r.raw).sort((x, y) => x - y);
console.log(
    `\n原始电平分布 p10 ${voiced[Math.floor(voiced.length * 0.1)].toFixed(1)}`,
    `median ${voiced[Math.floor(voiced.length * 0.5)].toFixed(1)}`,
    `p90 ${voiced[Math.floor(voiced.length * 0.9)].toFixed(1)} dBFS`,
);
