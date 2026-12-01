// 生成 Zilq 的 Z 字形图标（与应用内 public/icon.svg、build/icon-color.svg 版型一致）。
// 用 pngjs 逐像素光栅化 + 3x3 子采样抗锯齿，保持原图标尺寸与配色。
import { PNG } from 'pngjs';
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DEG = Math.PI / 180;

// 圆角矩形的覆盖率（3x3 子采样），坐标以 512 设计稿为基准。
function inRoundRect(px, py, x, y, w, h, r) {
  if (px < x || px > x + w || py < y || py > y + h) return false;
  const cx = Math.min(Math.max(px, x + r), x + w - r);
  const cy = Math.min(Math.max(py, y + r), y + h - r);
  const dx = px - cx;
  const dy = py - cy;
  return dx * dx + dy * dy <= r * r;
}

const THETA = -52 * DEG;
const COS = Math.cos(THETA);
const SIN = Math.sin(THETA);
const DIAGONAL = { cx: 241, cy: 256, w: 322, h: 88, r: 10 };

function inDiagonal(px, py) {
  const dx = px - DIAGONAL.cx;
  const dy = py - DIAGONAL.cy;
  const lx = dx * COS + dy * SIN + DIAGONAL.w / 2;
  const ly = -dx * SIN + dy * COS + DIAGONAL.h / 2;
  return inRoundRect(lx, ly, 0, 0, DIAGONAL.w, DIAGONAL.h, DIAGONAL.r);
}

function coverage(fn, px, py) {
  let hits = 0;
  for (let sy = 0; sy < 3; sy++) {
    for (let sx = 0; sx < 3; sx++) {
      if (fn(px + (sx + 0.5) / 3, py + (sy + 0.5) / 3)) hits++;
    }
  }
  return hits / 9;
}

function blend(buf, idx, color, alpha) {
  if (alpha <= 0) return;
  const a = Math.round(alpha * 255);
  buf.data[idx] = Math.round(buf.data[idx] * (1 - alpha) + color[0] * alpha);
  buf.data[idx + 1] = Math.round(buf.data[idx + 1] * (1 - alpha) + color[1] * alpha);
  buf.data[idx + 2] = Math.round(buf.data[idx + 2] * (1 - alpha) + color[2] * alpha);
  buf.data[idx + 3] = Math.max(buf.data[idx + 3], a);
}

// 设计稿块（512 坐标系）
const BLOCKS = {
  // 黑白版：三块全白
  mono: [
    { fn: (x, y) => inRoundRect(x, y, 141, 86, 200, 88, 10), color: [255, 255, 255] },
    { fn: inDiagonal, color: [255, 255, 255] },
    { fn: (x, y) => inRoundRect(x, y, 141, 338, 200, 88, 10), color: [255, 255, 255] },
  ],
  // 彩色版：黄 / 红 / 蓝，与原 icon-color.svg 一致
  color: [
    { fn: (x, y) => inRoundRect(x, y, 141, 86, 200, 88, 10), color: [247, 201, 24] },
    { fn: inDiagonal, color: [227, 52, 42] },
    { fn: (x, y) => inRoundRect(x, y, 141, 338, 200, 88, 10), color: [31, 91, 198] },
  ],
};

function drawAppIcon(blocks) {
  const size = 512;
  const png = new PNG({ width: size, height: size });
  const bg = (x, y) => inRoundRect(x, y, 32, 32, 448, 448, 112);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const idx = (size * y + x) << 2;
      const bgc = coverage(bg, x, y);
      if (bgc > 0) blend(png, idx, [0, 0, 0], bgc);
      for (const block of blocks) {
        const cov = coverage(block.fn, x, y) * bgc;
        if (cov > 0) blend(png, idx, block.color, cov);
      }
    }
  }
  return png;
}

// 托盘图标：透明底 + 黑色 Z（缩放设计稿到目标尺寸，沿用同一组块）
function drawTrayIcon(size) {
  const png = new PNG({ width: size, height: size });
  const scale = size / 512;
  const s = (v) => v * scale;
  const blocks = [
    (x, y) => inRoundRect(x / scale, y / scale, 141, 86, 200, 88, 10),
    (x, y) => inDiagonal(x / scale, y / scale),
    (x, y) => inRoundRect(x / scale, y / scale, 141, 338, 200, 88, 10),
  ];
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const idx = (size * y + x) << 2;
      let cov = 0;
      for (const fn of blocks) cov = Math.max(cov, coverage(fn, x, y));
      if (cov > 0) blend(png, idx, [0, 0, 0], cov);
    }
  }
  return png;
}

const outputs = [
  ['build/icon.png', drawAppIcon(BLOCKS.mono)],
  ['build/icon-color.png', drawAppIcon(BLOCKS.color)],
  ['build/trayTemplate.png', drawTrayIcon(16)],
  ['build/trayTemplate@2x.png', drawTrayIcon(32)],
];
for (const [name, png] of outputs) {
  const out = path.join(ROOT, name);
  writeFileSync(out, PNG.sync.write(png));
  console.log('wrote', name, `${png.width}x${png.height}`);
}
