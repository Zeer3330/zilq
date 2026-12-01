// 用传统 BMP(DIB) 条目生成 Folia.ico，兼容性优于 PNG-in-ICO。
// 依赖 ffmpeg（E:/Software/FFmpeg/bin/ffmpeg.exe）从 build/icon.png 生成各尺寸的 32bit BGRA BMP。
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const dir = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(dir, '..');
const ffmpeg = 'E:/Software/FFmpeg/bin/ffmpeg.exe';
const src = path.join(root, 'build', 'icon.png');
const sizes = [16, 32, 48, 64, 128, 256];

function bmpToIcoEntry(bmpBuf, size) {
    const pixelOffset = bmpBuf.readUInt32LE(10);
    const dib = Buffer.alloc(40);
    bmpBuf.copy(dib, 0, 14, 14 + 40);
    dib.writeInt32LE(size * 2, 8); // height = image + mask
    dib.writeUInt32LE(32, 14);
    dib.writeUInt32LE(0, 16);      // BI_RGB
    const pixels = Buffer.from(bmpBuf.subarray(pixelOffset, pixelOffset + size * size * 4));
    const maskRowBytes = Math.ceil(size / 32) * 4;
    const mask = Buffer.alloc(maskRowBytes * size);
    return Buffer.concat([dib, pixels, mask]);
}

const entriesData = sizes.map((size) => {
    const file = path.join(dir, `.bmp_${size}.bmp`);
    const r = spawnSync(ffmpeg, ['-y', '-loglevel', 'error', '-i', src, '-vf', `scale=${size}:${size},format=bgra`, '-pix_fmt', 'bgra', file]);
    if (r.status !== 0) throw new Error(`ffmpeg failed for ${size}`);
    const bmp = fs.readFileSync(file);
    fs.rmSync(file, { force: true });
    return bmpToIcoEntry(bmp, size);
});

const header = Buffer.alloc(6);
header.writeUInt16LE(0, 0);
header.writeUInt16LE(1, 2);
header.writeUInt16LE(sizes.length, 4);

let offset = header.length + 16 * sizes.length;
const entries = sizes.map((s, i) => {
    const e = Buffer.alloc(16);
    e[0] = s === 256 ? 0 : s;
    e[1] = s === 256 ? 0 : s;
    e.writeUInt16LE(1, 4);
    e.writeUInt16LE(32, 6);
    e.writeUInt32LE(entriesData[i].length, 8);
    e.writeUInt32LE(offset, 12);
    offset += entriesData[i].length;
    return e;
});

const out = path.join(dir, 'Folia.ico');
fs.writeFileSync(out, Buffer.concat([header, ...entries, ...entriesData]));
console.log(`wrote ${out} (BMP/DIB format)`);
