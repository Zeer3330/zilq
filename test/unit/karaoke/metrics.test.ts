import { describe, expect, it } from 'vitest';

import { falseNotesPerMinute, noteCoverage, octaveErrorRate, rawPitchAccuracy, voicingFalseAlarmRate, type NoteEvent } from '../../../src/karaoke/metrics';

const note = (start: number, end: number, midi: number): NoteEvent => ({ start, end, midi });

describe('引导音准离线指标', () => {
    it('覆盖率只统计时间重叠且音高一致的参考音', () => {
        const ref = [note(0, 1, 60), note(1, 2, 62)];
        const est = [note(0, 1, 60.2)];
        expect(noteCoverage(ref, est)).toBeCloseTo(0.5);
        expect(noteCoverage(ref, ref)).toBe(1);
    });

    it('误报率按每分钟统计，和覆盖率分开', () => {
        const ref = [note(0, 1, 60)];
        const est = [note(0, 1, 60), note(1.5, 2, 70)];
        expect(falseNotesPerMinute(ref, est, 2)).toBeCloseTo(30);
    });

    it('八度错误单独计数，不混进音高偏差', () => {
        const ref = [note(0, 1, 60), note(1, 2, 62)];
        const est = [note(0, 1, 72), note(1, 2, 62)];
        expect(octaveErrorRate(ref, est)).toBeCloseTo(0.5);
    });

    it('voicing false alarm 只统计参考无声的帧', () => {
        expect(voicingFalseAlarmRate([true, false, false], [true, true, false])).toBeCloseTo(0.5);
    });

    it('帧级 RPA@50 cents 对八度折返不扣分', () => {
        expect(rawPitchAccuracy([60, 0, 62], [60.1, 0, 74])).toBeCloseTo(1);
        expect(rawPitchAccuracy([60, 0, 62], [60.1, 64, 62])).toBeCloseTo(2 / 3);
    });
});
