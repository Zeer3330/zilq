import { describe, expect, it } from 'vitest';

import {
    guideGainOfTarget,
    initialSmartGuideState,
    nextGuideGain,
    type SmartGuideInput,
    type SmartGuideState,
} from '../../../src/karaoke/smartGuide';

// test/unit/karaoke/smartGuide.test.ts
// 智能伴唱状态机：跑调需要持续才渐入、回准要等滞回才渐出，手动推子不吃策略。

const input = (now: number, patch: Partial<SmartGuideInput> = {}): SmartGuideInput => ({
    now,
    centsDev: 0,
    voiced: true,
    noteActive: true,
    manualOverride: false,
    ...patch,
});

/** 把一串输入喂进状态机，返回每步的目标增益。 */
const feed = (start: SmartGuideState, steps: SmartGuideInput[]): number[] => {
    let state = start;
    return steps.map((step) => {
        const result = nextGuideGain(state, step);
        state = result.state;
        return result.target;
    });
};

describe('智能伴唱', () => {
    it('一次短暂跑调不渐入（300 ms 防抖）', () => {
        const targets = feed(initialSmartGuideState, [
            input(1000, { centsDev: 90 }),
            input(1100, { centsDev: 90 }),
            input(1200, { centsDev: 10 }),
        ]);
        expect(targets.every(target => target === 0)).toBe(true);
    });

    it('持续跑调 300 ms 后渐入，并至少保持 800 ms', () => {
        const targets = feed(initialSmartGuideState, [
            input(1000, { centsDev: 90 }),
            input(1200, { centsDev: 90 }),
            input(1350, { centsDev: 90 }),
            // 回准了，但还在最短保持期里。
            input(1500, { centsDev: 5 }),
            input(1900, { centsDev: 5 }),
        ]);
        expect(targets[2]).toBe(1);
        expect(targets[3]).toBe(1);
        expect(targets[4]).toBe(1);
    });

    it('回准并保持 500 ms 后渐出', () => {
        const targets = feed(initialSmartGuideState, [
            input(0, { centsDev: 90 }),
            input(300, { centsDev: 90 }),
            input(400, { centsDev: 90 }),
            // holding 起点 400 → 最短保持到 1200。
            input(1250, { centsDev: 5 }),
            input(1600, { centsDev: 5 }),
            input(1800, { centsDev: 5 }),
        ]);
        expect(targets.at(-1)).toBe(0);
    });

    it('该唱却没声也算需要原唱', () => {
        const targets = feed(initialSmartGuideState, [
            input(0, { voiced: false, centsDev: null }),
            input(350, { voiced: false, centsDev: null }),
        ]);
        expect(targets.at(-1)).toBe(1);
    });

    it('没到该唱的音时不渐入', () => {
        const targets = feed(initialSmartGuideState, [
            input(0, { noteActive: false, voiced: false, centsDev: null }),
            input(400, { noteActive: false, voiced: false, centsDev: null }),
        ]);
        expect(targets.every(target => target === 0)).toBe(true);
    });

    it('手动推子接管时不抢增益', () => {
        let state: SmartGuideState = initialSmartGuideState;
        state = nextGuideGain(state, input(0, { centsDev: 90 })).state;
        state = nextGuideGain(state, input(400, { centsDev: 90 })).state;
        const takeover = nextGuideGain(state, input(500, { centsDev: 5, manualOverride: true }));
        expect(takeover.target).toBe(0);
        expect(takeover.state.stage).toBe('idle');
    });

    it('目标增益乘用户偏好，0 就真的静音', () => {
        expect(guideGainOfTarget(0, 0.24)).toBe(0);
        expect(guideGainOfTarget(1, 0.24)).toBeCloseTo(0.24, 5);
        expect(guideGainOfTarget(1, 9)).toBe(2);
    });
});
