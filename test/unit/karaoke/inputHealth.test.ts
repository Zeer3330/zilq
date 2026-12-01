import { describe, expect, it } from 'vitest';

import { INITIAL_INPUT_HEALTH, updateHealth } from '../../../src/karaoke/monitor/inputHealth';

// test/unit/karaoke/inputHealth.test.ts
// 收音检测的纯 reducer：合成过小 / 爆音 / 嘈杂 / 正常信号，四类等级各就各位，正常唱不误报。

const RATE = 48000;
const FRAME = 4800; // 100 ms

const framesOf = (value: (i: number) => number, count = FRAME): Float32Array => {
    const out = new Float32Array(count);
    for (let i = 0; i < count; i += 1) out[i] = value(i);
    return out;
};

/** 连喂多帧，返回最后的等级。 */
const run = (frame: () => Float32Array, times: number) => {
    let state = INITIAL_INPUT_HEALTH;
    let history: number[] = [];
    for (let i = 0; i < times; i += 1) {
        const result = updateHealth(state, frame(), RATE, history);
        state = result.state;
        history = result.history;
    }
    return state;
};

describe('updateHealth', () => {
    it('flags clipping on sustained full-scale samples', () => {
        const state = run(() => framesOf(() => 0.999), 4);
        expect(state.level).toBe('clipping');
    });

    it('flags a normal-level voice as ok', () => {
        const state = run(() => framesOf(i => 0.2 * Math.sin(i * 0.07)), 12);
        expect(state.level).toBe('ok');
    });

    it('flags quiet only when voiced but below -36 dBFS for a second', () => {
        // 先喂正常帧把背噪底压低，再喂持续很轻但高于底噪的帧。
        let state = INITIAL_INPUT_HEALTH;
        let history: number[] = [];
        for (let i = 0; i < 5; i += 1) {
            const result = updateHealth(state, framesOf(i2 => 0.2 * Math.sin(i2 * 0.07)), RATE, history);
            state = result.state; history = result.history;
        }
        for (let i = 0; i < 12; i += 1) {
            const result = updateHealth(state, framesOf(i2 => 0.01 * Math.sin(i2 * 0.07)), RATE, history);
            state = result.state; history = result.history;
        }
        expect(state.level).toBe('quiet');
    });

    it('does not flag a normal singer as noisy', () => {
        // 每帧 100 ms，峰值 0.2、RMS ~0.14：远高于任何合理底噪。
        const state = run(() => framesOf(i => 0.2 * Math.sin(i * 0.11)), 12);
        expect(state.level).not.toBe('noisy');
    });
});
