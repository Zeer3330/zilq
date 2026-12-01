// src/karaoke/metrics.ts
// 离线评估引导音准：不能只看画面顺不顺，必须把「覆盖率」和「误报率」分开看。
// 指标口径参考 mir_eval / Muisa 研究文档：RPA@50 cents、octave error、voicing false alarm、
// false notes/min。这里只处理 note event，不声称与 mir_eval 数值逐项等价。

import { foldSemitones } from './scoring';

export type NoteEvent = { start: number; end: number; midi: number };

const overlap = (a: NoteEvent, b: NoteEvent): number =>
    Math.max(0, Math.min(a.end, b.end) - Math.max(a.start, b.start));

/** 一条参考音被估算音覆盖到的比例，容差 120 ms。 */
export const noteCoverage = (reference: readonly NoteEvent[], estimated: readonly NoteEvent[], tolerance = 0.12): number => {
    if (reference.length === 0) return 1;
    const matched = reference.filter(ref => estimated.some(est =>
        overlap(ref, est) > 0 && est.midi > 0 && Math.abs(foldSemitones(est.midi - ref.midi)) < 0.5
        && Math.abs((est.start + est.end) / 2 - (ref.start + ref.end) / 2) <= tolerance,
    )).length;
    return matched / reference.length;
};

/** 估算音里有几条在参考谱里完全找不到对应时间窗：伪阳性的 absolute 数量。 */
export const falseNoteCount = (reference: readonly NoteEvent[], estimated: readonly NoteEvent[]): number =>
    estimated.filter(est => !reference.some(ref => overlap(ref, est) > 0)).length;

/** 每分钟伪阳性音符数；时长必须 >0。 */
export const falseNotesPerMinute = (
    reference: readonly NoteEvent[],
    estimated: readonly NoteEvent[],
    durationSec: number,
): number => (durationSec > 0 ? falseNoteCount(reference, estimated) * 60 / durationSec : 0);

/** 匹配上的音对里，差一整个八度的比例。 */
export const octaveErrorRate = (reference: readonly NoteEvent[], estimated: readonly NoteEvent[]): number => {
    const pairs: Array<[NoteEvent, NoteEvent]> = [];
    reference.forEach(ref => {
        estimated.forEach(est => {
            if (overlap(ref, est) <= 0) return;
            pairs.push([ref, est]);
        });
    });
    if (pairs.length === 0) return 0;
    const wrong = pairs.filter(([ref, est]) => Math.abs(est.midi - ref.midi) >= 10.5
        && Math.abs(est.midi - ref.midi) <= 13.5).length;
    return wrong / pairs.length;
};

/** 本该无声的帧里有多少被判成有声：voicing false alarm。 */
export const voicingFalseAlarmRate = (
    referenceVoiced: readonly boolean[],
    estimatedVoiced: readonly boolean[],
): number => {
    let unvoiced = 0;
    let falseAlarms = 0;
    const length = Math.min(referenceVoiced.length, estimatedVoiced.length);
    for (let i = 0; i < length; i += 1) {
        if (referenceVoiced[i]) continue;
        unvoiced += 1;
        if (estimatedVoiced[i]) falseAlarms += 1;
    }
    return unvoiced > 0 ? falseAlarms / unvoiced : 0;
};

/** 帧级准确率（RPA@50 cents）：两个等长 midi 序列逐帧比较，unvoiced 用 0 表示。 */
export const rawPitchAccuracy = (
    reference: readonly number[],
    estimated: readonly number[],
): number => {
    const length = Math.min(reference.length, estimated.length);
    if (length === 0) return 1;
    let correct = 0;
    for (let i = 0; i < length; i += 1) {
        if (reference[i] <= 0 && estimated[i] <= 0) {
            correct += 1;
        } else if (reference[i] > 0 && estimated[i] > 0
            && Math.abs(foldSemitones(estimated[i] - reference[i])) <= 0.5) {
            correct += 1;
        }
    }
    return correct / length;
};
