// test/manual/karaoke-score-calibration/weight-sensitivity.mjs
// 五维权重敏感性：不改代码，只在 fixtures.json 已有的机器五维分上扰动权重，看总分与评级怎么动。
// 回答两个问题：① 现权重下各维度实际影响力多大；② 权重挪多少才足以改变评级（是否「怎么调都差不多」）。
// 跑法：node --experimental-strip-types test/manual/karaoke-score-calibration/weight-sensitivity.mjs

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const { SCORE_WEIGHTS, gradeOf } = await import(pathToFileURL(path.join(root, 'src/karaoke/scoring.ts')).href);

const fixtures = JSON.parse(fs.readFileSync(path.join(root, 'test/manual/karaoke-score-calibration/fixtures.json'), 'utf8')).fixtures;
const DIMS = ['pitch', 'rhythm', 'completeness', 'breath', 'technique'];

const scoreOf = (machine, weights) => 100 * DIMS.reduce((sum, dim) => sum + weights[dim] * machine[dim], 0);

/** 把 `dim` 的权重加 `delta`，差额按其余维度现有权重的比例摊掉，保持和为 1。 */
const shiftWeight = (weights, dim, delta) => {
    const others = DIMS.filter(name => name !== dim);
    const total = others.reduce((sum, name) => sum + weights[name], 0);
    const next = { ...weights, [dim]: weights[dim] + delta };
    others.forEach(name => { next[name] = weights[name] - delta * (weights[name] / total); });
    return next;
};

const rows = [];
for (const dim of DIMS) {
    for (const delta of [0.05, -0.05, 0.10]) {
        const weights = shiftWeight(SCORE_WEIGHTS, dim, delta);
        const deltas = fixtures.map(row => scoreOf(row.machine, weights) - scoreOf(row.machine, SCORE_WEIGHTS));
        const flips = fixtures.filter(row => gradeOf(scoreOf(row.machine, weights)) !== gradeOf(scoreOf(row.machine, SCORE_WEIGHTS))).length;
        rows.push({
            dim,
            delta,
            weightAfter: Number(weights[dim].toFixed(3)),
            meanScoreDelta: Number((deltas.reduce((sum, v) => sum + v, 0) / deltas.length).toFixed(2)),
            maxAbsScoreDelta: Number(Math.max(...deltas.map(Math.abs)).toFixed(2)),
            gradeFlips: `${flips}/${fixtures.length}`,
        });
    }
}

// 现权重下每个维度的「实际杠杆」：把一维从 0 拉到 1，总分能差多少。
const leverage = Object.fromEntries(DIMS.map(dim => [
    dim,
    Number((100 * SCORE_WEIGHTS[dim]).toFixed(1)),
]));

const report = {
    generatedAt: new Date().toISOString(),
    weights: SCORE_WEIGHTS,
    fixtures: fixtures.length,
    maxScoreWithBreathAndTechniqueZero: Number((100 * (1 - SCORE_WEIGHTS.breath - SCORE_WEIGHTS.technique)).toFixed(1)),
    leveragePerPoint: leverage,
    rows,
};
fs.writeFileSync(path.join(root, 'docs/karaoke-weight-sensitivity.json'), JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
