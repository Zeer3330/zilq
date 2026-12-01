import type { KaraokeSegmentResult } from './karaokeTake';

// src/karaoke/scoring.ts
// 按「段」评分，不按整首：一段 = 一行歌词。公式见 docs/karaoke-plan.md §6。
// hits 是每个字第一次起音时记下的音分偏差、起拍偏差与清晰度；没唱的字不计入音准/节奏，
// 但会拉低完整度，所以抢拍、漏字都能落到分上。

export type WordHit = {
    cents: number;
    offset: number;
    clarity: number;
};

export type LiveScore = {
    pitch: number;
    rhythm: number;
    completeness: number;
    /** 长音气息：长音里能量越稳越高（P2-7）。 */
    breath: number;
    /** 技巧：颤音 + 动态（P2-7）。 */
    technique: number;
    score: number;
    sung: number;
    total: number;
};

export type PitchPoint = { t: number; midi: number; clarity: number; energy?: number };

const clamp01 = (value: number) => Math.max(0, Math.min(1, value));

/**
 * 八度归位后的半音差。男声降八度唱女声的歌、合唱时低八度垫底，都还是同一个音：
 * UltraStar 把检测到的音上下平移 12 的整数倍直到落进 ±6，Nightingale 则直接按模 12 比。
 */
export const foldSemitones = (delta: number): number => delta - 12 * Math.round(delta / 12);

/** 一个音高采样相对目标音的吻合度（0..1）。±25 音分内算唱准，之后线性降到 ±100 音分为 0。
 *  旧公式从第一音分就开始扣，跟着线唱的细微抖动也会被算成失准。 */
export const pitchMatch = (midi: number, target: number): number => (
    clamp01(1 - Math.max(0, Math.abs(foldSemitones(midi - target)) * 100 - 25) / 75)
);

/** 起拍吻合度：±100 ms 内给满分，±500 ms 外为 0。比旧的 ±300 ms 硬门限更贴近 K 歌判定。 */
const onsetMatch = (deltaSec: number): number => (
    clamp01(1 - Math.max(0, Math.abs(deltaSec) - 0.1) / 0.4)
);

/**
 * 取这一刻真正对应的音符下标。音符按 start 排序，两个相邻音符的 ±0.12 s 容差会重叠：
 * 落在音符实际区间里优先；在缝隙里就取离哪个音符的边界更近的那个。
 * 旧实现 `find` 永远返回靠前那条，换音处唱对的音会被拿去和上一条比，整段分数被系统性拉低。
 */
const noteIndexAt = (notes: readonly { start: number; end: number }[], at: number): number => {
    let found = -1;
    let best = Number.POSITIVE_INFINITY;
    for (let i = 0; i < notes.length; i += 1) {
        const note = notes[i];
        if (note.start - 0.12 > at) break;
        if (at > note.end + 0.12) continue;
        const inside = at >= note.start && at <= note.end;
        const distance = inside ? 0 : Math.min(Math.abs(at - note.start), Math.abs(at - note.end));
        if (distance < best) {
            best = distance;
            found = i;
        }
    }
    return found;
};

export const scoreFromHits = (hits: readonly WordHit[], total: number, passed: number): LiveScore => {
    const counted = hits.filter(hit => hit.clarity > 0.6);
    if (total === 0) return { pitch: 0, rhythm: 0, completeness: 0, breath: 0, technique: 0, score: 0, sung: 0, total: 0 };
    const pitch = counted.length
        ? counted.reduce((sum, hit) => sum + clamp01(1 - Math.abs(hit.cents) / 100), 0) / counted.length
        : 0;
    const rhythm = counted.length
        ? counted.reduce((sum, hit) => sum + clamp01(1 - Math.abs(hit.offset) / 0.25), 0) / counted.length
        : 0;
    // 只有真的发出声的字才算「唱到了」：光跟着时间轴走、麦克风里一片安静的，完整度就是 0，
    // 否则不出声也能靠 0.15 的权重白拿 15 分一段。
    const voiced = hits.filter(hit => hit.clarity > 0.5).length;
    const expected = Math.max(1, Math.min(total, passed));
    const completeness = clamp01(voiced / expected);
    // 逐字命中版没有能量序列，气息与技巧给 0（宁可少给，也不白送两成分）。
    const breath = 0;
    const technique = 0;
    const score = weightedScore({ pitch, rhythm, completeness, breath, technique, sung: voiced, total });
    return { pitch, rhythm, completeness, breath, technique, score, sung: voiced, total };
};

/** 总分权重：音准是主体（人声落在音准带里的时间占比占八成），其余只作修正。 */
export const SCORE_WEIGHTS = {
    pitch: 0.80,
    rhythm: 0.08,
    completeness: 0.06,
    breath: 0.03,
    technique: 0.03,
} as const;

/** 音准带的半宽：50 音分（半音的一半），与全民K歌类应用的「命中窗口」量级一致。 */
export const IN_TUNE_CENTS = 50;

/**
 * 人声在音准带里的时间占比：每个有声采样按它那一刻的引导音高判断，
 * 落在 ±50 音分内算命中。分母只算有引导音的有声帧，间奏不算跑调。
 */
export const inTuneRatioOf = (
    points: readonly PitchPoint[],
    guide: readonly { start: number; end: number; midi: number }[],
    from: number,
    to: number,
    toleranceCents = IN_TUNE_CENTS,
): { ratio: number; voiced: number; hits: number } => {
    let voiced = 0;
    let hits = 0;
    points.forEach((point) => {
        if (point.t < from || point.t > to || point.clarity <= 0.5) return;
        const index = noteIndexAt(guide, point.t);
        if (index < 0) return;
        voiced += 1;
        if (Math.abs(foldSemitones(point.midi - guide[index].midi)) * 100 <= toleranceCents) hits += 1;
    });
    return { ratio: voiced ? hits / voiced : 0, voiced, hits };
};

const weightedScore = (score: Omit<LiveScore, 'score'>): number => 100 * (
    SCORE_WEIGHTS.pitch * score.pitch
    + SCORE_WEIGHTS.rhythm * score.rhythm
    + SCORE_WEIGHTS.completeness * score.completeness
    + SCORE_WEIGHTS.breath * score.breath
    + SCORE_WEIGHTS.technique * score.technique
);

/** 有声的连续段：断超过 200 ms 或掉到 clarity 门限以下就断开。 */
const voicedRuns = (points: readonly PitchPoint[]): PitchPoint[][] => {
    const runs: PitchPoint[][] = [];
    let run: PitchPoint[] = [];
    points.forEach((point) => {
        const last = run.at(-1);
        if (!last || point.t - last.t > 0.2) {
            if (run.length > 1) runs.push(run);
            run = [point];
            return;
        }
        run.push(point);
    });
    if (run.length > 1) runs.push(run);
    return runs;
};

const meanOf = (values: readonly number[]): number => (
    values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : 0
);

/**
 * 气息：长音（≥400 ms）里的能量平稳度。取每段能量的变异系数，越稳分越高。
 * 没有能量序列（旧调用、或这一窗没有长音）时给 0.5 的中性分，不奖不罚。
 */
export const breathScore = (points: readonly PitchPoint[]): number => {
    const runs = voicedRuns(points).filter(run => (run.at(-1)?.t ?? 0) - (run[0]?.t ?? 0) >= 0.4);
    const values: number[] = [];
    runs.forEach((run) => {
        const energies = run.map(point => point.energy).filter((value): value is number => typeof value === 'number');
        if (energies.length < 4) return;
        const mean = meanOf(energies);
        if (mean <= 1e-6) return;
        const variance = meanOf(energies.map(value => (value - mean) * (value - mean)));
        const cv = Math.sqrt(variance) / mean;
        values.push(clamp01(1 - cv / 0.45));
    });
    return values.length ? meanOf(values) : 0;
};

/** 颤音：4–7 Hz、20–80 音分的振荡。按过零率估频率、按平均偏离估幅度，取最像的一段。 */
export const vibratoScore = (points: readonly PitchPoint[]): number => {
    let best = 0;
    voicedRuns(points).forEach((run) => {
        const duration = (run.at(-1)?.t ?? 0) - (run[0]?.t ?? 0);
        if (duration < 0.5) return;
        const midi = run.map(point => point.midi);
        const mean = meanOf(midi);
        const deviations = midi.map(value => value - mean);
        const amplitudeCents = meanOf(deviations.map(value => Math.abs(value))) * 100;
        let crossings = 0;
        for (let i = 1; i < deviations.length; i += 1) {
            if ((deviations[i - 1] < 0 && deviations[i] >= 0) || (deviations[i - 1] >= 0 && deviations[i] < 0)) {
                crossings += 1;
            }
        }
        const rate = crossings / (2 * duration);
        // 4–7 Hz 附近最像人声颤音；幅度到 30 音分就算「颤得起来」，再大不再加分。
        const rateScore = clamp01(1 - Math.abs(rate - 5.5) / 3.5);
        const amplitudeScore = clamp01(amplitudeCents / 30);
        best = Math.max(best, rateScore * amplitudeScore);
    });
    return best;
};

/** 动态：有声段能量的 10%–90% 分位差落在 6–18 dB 之间最自然，太平或太跳都扣分。 */
export const dynamicsScore = (points: readonly PitchPoint[]): number => {
    const energies = points
        .filter(point => point.clarity > 0.5 && typeof point.energy === 'number' && point.energy > 1e-6)
        .map(point => point.energy as number);
    if (energies.length < 8) return 0;
    const sorted = [...energies].sort((a, b) => a - b);
    const low = sorted[Math.floor(sorted.length * 0.1)];
    const high = sorted[Math.floor(sorted.length * 0.9)];
    const rangeDb = 20 * Math.log10(high / Math.max(1e-6, low));
    if (rangeDb >= 6 && rangeDb <= 18) return 1;
    return clamp01(1 - (rangeDb < 6 ? (6 - rangeDb) / 6 : (rangeDb - 18) / 18));
};

/**
 * 滑动窗口实时评分（参考 SingStar 类实现：逐音节判定 + 固定播放头 + 连续曲线）。
 * 点来自麦克风每帧的 YIN 结果，note 来自全曲引导带，跨行连续，所以分数每一帧都能动，
 * 而不是等一整行唱完才结算一次。
 */
export const scoreWindow = (
    points: readonly PitchPoint[],
    notes: readonly { start: number; end: number; midi: number }[],
    from: number,
    to: number,
    /** 引导音准带（已按升降调平移）。给了就用「落在容差带里的时间占比」当音准分，
     *  与逐句结算用同一口径；没给时退回逐音符命中，供不人声分轨的旧调用使用。 */
    guide?: readonly { start: number; end: number; midi: number }[],
): LiveScore => {
    const windowNotes = notes.filter(note => note.end >= from && note.start <= to);
    if (windowNotes.length === 0 || to <= from) {
        return { pitch: 0, rhythm: 0, completeness: 0, breath: 0, technique: 0, score: 0, sung: 0, total: 0 };
    }
    const voiced = points.filter(point => point.t >= from && point.t <= to && point.clarity > 0.5);
    const matches: number[] = [];
    /** 每个音符收到的人声采样时刻：起拍按每个音符各自的第一帧算，连唱不再只算整行第一帧。 */
    const noteTimes = new Map<number, number[]>();

    voiced.forEach((point) => {
        const noteIndex = noteIndexAt(windowNotes, point.t);
        if (noteIndex < 0) return;
        matches.push(pitchMatch(point.midi, windowNotes[noteIndex].midi));
        const times = noteTimes.get(noteIndex);
        if (times) times.push(point.t);
        else noteTimes.set(noteIndex, [point.t]);
    });
    const hitNotes = new Set(noteTimes.keys());
    const onsets = [...noteTimes.entries()].map(([noteIndex, times]) => (
        onsetMatch(Math.min(...times) - windowNotes[noteIndex].start)
    ));

    const average = (values: number[]) => values.length
        ? values.reduce((sum, value) => sum + value, 0) / values.length
        : 0;
    const tuned = guide && guide.length > 0 ? inTuneRatioOf(voiced, guide, from, to) : null;
    const pitch = tuned ? tuned.ratio : average(matches);
    const rhythm = average(onsets);
    const completeness = clamp01(hitNotes.size / windowNotes.length);
    // P2-7：气息与技巧只看这一窗里的有声段；技巧 = 颤音为主、动态为辅。
    const windowPoints = voiced;
    const breath = breathScore(windowPoints);
    const technique = 0.7 * vibratoScore(windowPoints) + 0.3 * dynamicsScore(windowPoints);
    // 只要这一句真的出了声就算唱过：哪怕全跑调也要留下低分，不能退化成「未唱」。
    const sung = tuned && tuned.voiced > 0 ? tuned.voiced : hitNotes.size;
    const score = weightedScore({ pitch, rhythm, completeness, breath, technique, sung, total: windowNotes.length });
    return { pitch, rhythm, completeness, breath, technique, score, sung, total: windowNotes.length };
};

export const gradeOf = (score: number): 'S' | 'A' | 'B' | 'C' | 'D' => (
    score >= 90 ? 'S' : score >= 80 ? 'A' : score >= 65 ? 'B' : score >= 50 ? 'C' : 'D'
);

export const asSegmentResult = (
    index: number,
    words: number,
    live: LiveScore,
): KaraokeSegmentResult => ({
    index,
    score: live.score,
    pitch: live.pitch,
    rhythm: live.rhythm,
    completeness: live.completeness,
    breath: live.breath,
    technique: live.technique,
    words,
});
