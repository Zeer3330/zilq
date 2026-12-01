// 生成五维打分校准夹具：24 段合成演唱，覆盖「音准/节奏/完整度/气息/技巧」各自的强弱组合。
// 输出 fixtures.json：每段带五维的机器分与当前权重下的总分，供人工听/看后填 subjectiveScore。
// 用法：npx tsx test/manual/karaoke-score-calibration/generateFixtures.ts

import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { SCORE_WEIGHTS, scoreWindow, type PitchPoint } from '../../../src/karaoke/scoring';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const RATE_STEP = 0.02;
const NOTE = { start: 0, end: 2, midi: 60 };

type Fixture = {
  id: string;
  labels: Record<string, 'high' | 'low'>;
  note: typeof NOTE;
  points: PitchPoint[];
  machine: ReturnType<typeof scoreWindow>;
  subjectiveScore: number | null;
};

/** 确定性伪随机：同一份夹具每次重生成都一样，人工标注才能对得上。 */
const noise = (seed: number): (() => number) => {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 0x100000000;
  };
};

const makePoints = (config: {
  seed: number;
  cents: number;
  onsetDelay: number;
  missingTail: number;
  steady: boolean;
  vibrato: boolean;
}): PitchPoint[] => {
  const rand = noise(config.seed);
  const points: PitchPoint[] = [];
  for (let t = 0; t < 2; t += RATE_STEP) {
    if (t > 2 - config.missingTail) continue;
    const wobble = config.vibrato ? Math.sin(2 * Math.PI * 5 * t) * 0.5 : 0;
    const jitter = (rand() - 0.5) * (config.steady ? 0.01 : 0.3);
    const energy = config.steady ? 0.3 : 0.06 + rand() * 0.5;
    points.push({
      t: Number(t.toFixed(3)),
      midi: NOTE.midi + config.cents / 100 + wobble + jitter,
      clarity: 0.9,
      energy,
    });
  }
  return points.map((point, index) => (
    index === 0 ? { ...point, t: Number((point.t + config.onsetDelay).toFixed(3)) } : point
  ));
};

// 24 段：5 个维度各自单独拉高/拉低再叠加几组混合，标出人工复核时最该关注的维度。
const cases = [
  { cents: 0, onsetDelay: 0, missingTail: 0, steady: true, vibrato: false },
  { cents: 55, onsetDelay: 0, missingTail: 0, steady: true, vibrato: false },
  { cents: 0, onsetDelay: 0.28, missingTail: 0, steady: true, vibrato: false },
  { cents: 0, onsetDelay: 0, missingTail: 0.8, steady: true, vibrato: false },
  { cents: 0, onsetDelay: 0, missingTail: 0, steady: false, vibrato: false },
  { cents: 0, onsetDelay: 0, missingTail: 0, steady: true, vibrato: true },
  { cents: 35, onsetDelay: 0.2, missingTail: 0.4, steady: false, vibrato: false },
  { cents: 15, onsetDelay: 0.1, missingTail: 0.2, steady: true, vibrato: true },
];
const dims = ['pitch', 'rhythm', 'completeness', 'breath', 'technique'] as const;
const fixtures: Fixture[] = [];
for (let repeat = 0; repeat < 3; repeat += 1) {
  for (let index = 0; index < cases.length; index += 1) {
    const config = cases[index];
    const points = makePoints({ ...config, seed: 1000 + repeat * 97 + index });
    const machine = scoreWindow(points, [NOTE], 0, 2);
    fixtures.push({
      id: `f${String(repeat * cases.length + index + 1).padStart(2, '0')}`,
      labels: {
        pitch: Math.abs(config.cents) < 25 ? 'high' : 'low',
        rhythm: config.onsetDelay < 0.1 ? 'high' : 'low',
        completeness: config.missingTail < 0.3 ? 'high' : 'low',
        breath: config.steady ? 'high' : 'low',
        technique: config.vibrato ? 'high' : 'low',
      },
      note: NOTE,
      points,
      machine,
      subjectiveScore: null,
    });
  }
}

mkdirSync(DIR, { recursive: true });
writeFileSync(path.join(DIR, 'fixtures.json'), JSON.stringify({
  generatedAt: new Date().toISOString(),
  weightsAtGeneration: SCORE_WEIGHTS,
  fixtures,
}, null, 2));
console.log(`wrote ${fixtures.length} fixtures; dims: ${dims.join(', ')}`);
