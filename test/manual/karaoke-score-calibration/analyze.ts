// 把人工听/看后的主观分填进 fixtures.json 的 subjectiveScore，再跑这个脚本拟合五维权重。
// 约束：权重非负、下限 0.05、和为 1；目标函数 = 机器总分与主观分的最小二乘。
// 同时报拟合前后的 Spearman 等级相关，避免「分数接近但排序全反」。
// 用法：npx tsx test/manual/karaoke-score-calibration/analyze.ts [--input <file>] [--write]

import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { SCORE_WEIGHTS } from '../../../src/karaoke/scoring';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const inputFlag = process.argv.findIndex(arg => arg === '--input');
const FILE = inputFlag >= 0 ? path.resolve(process.argv[inputFlag + 1]) : path.join(DIR, 'fixtures.json');
const DIMS = ['pitch', 'rhythm', 'completeness', 'breath', 'technique'] as const;
type Weights = Record<typeof DIMS[number], number>;

const data = JSON.parse(readFileSync(FILE, 'utf8')) as {
  fixtures: Array<{ id: string; machine: Record<typeof DIMS[number] | 'score', number>; subjectiveScore: number | null }>;
};
const labelled = data.fixtures.filter(row => typeof row.subjectiveScore === 'number');
if (labelled.length < 20) {
  console.error(`只有 ${labelled.length} 条标注；按流程至少需要 20 条（建议 24–30 条）。`);
  process.exit(1);
}

const predict = (row: typeof labelled[number], w: Weights): number => (
  100 * DIMS.reduce((sum, dim) => sum + w[dim] * row.machine[dim], 0)
);
const mse = (w: Weights): number => labelled.reduce(
  (sum, row) => sum + (predict(row, w) - (row.subjectiveScore as number)) ** 2, 0,
) / labelled.length;

/** 从任一点出发，沿两维做等和移动，步长逐轮减半；下限 0.05 保证没有维度被悄悄关掉。 */
const fit = (): Weights => {
  let best: Weights = { ...SCORE_WEIGHTS };
  let bestLoss = mse(best);
  for (let step = 0.1; step >= 0.001; step /= 2) {
    let improved = true;
    while (improved) {
      improved = false;
      for (let i = 0; i < DIMS.length; i += 1) {
        for (let j = i + 1; j < DIMS.length; j += 1) {
          for (const delta of [step, -step]) {
            const next = { ...best, [DIMS[i]]: best[DIMS[i]] + delta, [DIMS[j]]: best[DIMS[j]] - delta };
            if (DIMS.some(dim => next[dim] < 0.05 || next[dim] > 0.85)) continue;
            const loss = mse(next);
            if (loss < bestLoss - 1e-9) { best = next; bestLoss = loss; improved = true; }
          }
        }
      }
    }
  }
  return best;
};

const rank = (values: number[]): number[] => {
  const order = values.map((value, index) => ({ value, index })).sort((a, b) => a.value - b.value);
  const out = new Array<number>(values.length);
  order.forEach(({ index }, position) => { out[index] = position + 1; });
  return out;
};
const spearman = (a: number[], b: number[]): number => {
  const ra = rank(a); const rb = rank(b);
  const n = a.length;
  const d2 = ra.reduce((sum, value, i) => sum + (value - rb[i]) ** 2, 0);
  return 1 - (6 * d2) / (n * (n * n - 1));
};

const fitted = fit();
const before = labelled.map(row => predict(row, SCORE_WEIGHTS));
const after = labelled.map(row => predict(row, fitted));
const labels = labelled.map(row => row.subjectiveScore as number);
const report = {
  labelled: labelled.length,
  before: { mse: mse(SCORE_WEIGHTS), spearman: spearman(before, labels), weights: SCORE_WEIGHTS },
  after: { mse: mse(fitted), spearman: spearman(after, labels), weights: fitted },
  perFixture: labelled.map((row, i) => ({
    id: row.id, subjective: labels[i], before: Number(before[i].toFixed(2)), after: Number(after[i].toFixed(2)),
  })),
};
console.log(JSON.stringify(report, null, 2));

if (process.argv.includes('--write')) {
  const payload = JSON.parse(readFileSync(FILE, 'utf8')) as Record<string, unknown>;
  payload.calibration = report;
  writeFileSync(FILE, JSON.stringify(payload, null, 2));
  console.log(`wrote calibration into ${FILE}`);
}
