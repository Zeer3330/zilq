import { detectPitch } from '../pitch';

// src/karaoke/record/pitchCorrect.ts
// P3-1 规则版修音：按音符谱的目标音把这一段人声整体移调过去，再按强度与逐句勾选决定动不动。
// 做法是「段内升采样 → 线性插值拉回原长约」的时长保持移调（不是 PSOLA），只处理 ±200 音分内的偏差；
// 超过这个范围多半是检测翻八度或整句换了唱法，硬拉只会更难听。纯数组运算，单测可直接断言音高变化。

export type CorrectTarget = {
    start: number;
    end: number;
    /** 目标音（MIDI，可带小数）。 */
    midi: number;
    /** 这句歌词在歌词数组里的下标；没有归属时为 null。 */
    line: number | null;
};

/** 只在段落够长时才修：太短的段测不准，也听不出差别。 */
const MIN_TARGET_SEC = 0.12;
/** 偏差超过 ±200 音分就不动。 */
const MAX_CORRECT_CENTS = 200;
/** 测音高用的窗长（秒）。 */
const PROBE_SEC = 0.06;

/** 段内中位音高（MIDI）；测不到（清音/静音）返回 null。 */
const segmentMidiOf = (vocal: Float32Array, rate: number, start: number, end: number): number | null => {
    const length = Math.max(256, Math.round(PROBE_SEC * rate));
    const span = end - start;
    if (span < length + 1) return null;
    const probes = [0.15, 0.5, 0.85].map(position => start + Math.round((span - length) * position));
    const values: number[] = [];
    probes.forEach((from) => {
        const window = vocal.subarray(from, from + length);
        const pitch = detectPitch(window, rate);
        if (pitch && pitch.clarity > 0.6) values.push(pitch.midi);
    });
    if (values.length === 0) return null;
    values.sort((a, b) => a - b);
    return values[values.length >> 1];
};

/** 线性插值重采样：`ratio > 1` 读得更快（音高升高、变短）。 */
const resample = (data: Float32Array, ratio: number): Float32Array => {
    const length = Math.max(2, Math.round(data.length / ratio));
    const out = new Float32Array(length);
    for (let i = 0; i < length; i += 1) {
        const at = i * ratio;
        const index = Math.floor(at);
        const frac = at - index;
        const a = data[Math.min(data.length - 1, index)] ?? 0;
        const b = data[Math.min(data.length - 1, index + 1)] ?? a;
        out[i] = a + (b - a) * frac;
    }
    return out;
};

/** 修音段两端回到原声的交叉长度：40 ms，够避开单样本跳变，又不至于糊掉整个音符。 */
const CROSSFADE_SEC = 0.04;

/**
 * 段内移调：按 ratio 重采样这一段（音高变、时长按比例变），贴回原段长。
 * 两个接缝都必须交叉到原声：升调时重采样结果变短，后半段补原声；降调时结果偏长，截到段长。
 * 段末那一格一定要回到原采样，否则和后面未修的音频直接相接会「啪」一声（单样本断层 = 电流声）。
 * 这是规则版（不是 PSOLA）的已知代价：段的尾部会回到原音高，修正越大、段越短越听得出。
 */
const shiftSegment = (
    vocal: Float32Array,
    start: number,
    end: number,
    ratio: number,
    rate: number,
): Float32Array => {
    const segment = vocal.subarray(start, end);
    const shifted = resample(segment, ratio);
    const out = new Float32Array(segment.length);
    const cross = Math.min(Math.round(CROSSFADE_SEC * rate), Math.floor(out.length / 4));
    if (shifted.length >= out.length) {
        // 降调：重采样后偏长，截到段长；尾部 40 ms 交回原声，接上段后没修的部分。
        out.set(shifted.subarray(0, out.length));
        for (let i = 0; i < cross; i += 1) {
            const at = out.length - cross + i;
            const t = (i + 1) / cross;
            out[at] = out[at] * (1 - t) + segment[at] * t;
        }
        return out;
    }
    // 升调：重采样后变短，余下补原声。接缝两侧同时交叉：
    // 只把原声从 0 淡入、却不让重采样尾淡出，会在接缝处掉到近零再弹回，听感的「一帧卡顿 + 电流声」。
    const seam = shifted.length;
    out.set(shifted);
    out.set(segment.subarray(seam), seam);
    const seamCross = Math.min(cross, Math.floor(seam / 4));
    for (let i = 0; i < seamCross; i += 1) {
        const at = seam - seamCross + i;
        const t = (i + 1) / seamCross;
        out[at] = shifted[at] * (1 - t) + segment[at] * t;
    }
    return out;
};

/**
 * 按目标音修音。`strength` 0..1 是实际补偿的比例（0 = 原样），`excludeLines` 里的行整句跳过。
 * 返回与输入等长的新数组；不需要修时原样复制（调用方仍然拿到一份可写副本）。
 */
export const correctVocal = (
    vocal: Float32Array,
    rate: number,
    targets: readonly CorrectTarget[],
    options: { strength: number; excludeLines?: ReadonlySet<number> } = { strength: 0 },
): Float32Array => {
    const out = new Float32Array(vocal);
    const strength = Math.max(0, Math.min(1, options.strength));
    if (strength <= 0) return out;
    const exclude = options.excludeLines ?? new Set<number>();
    let applied = 0;

    targets.forEach((target) => {
        if (target.line !== null && exclude.has(target.line)) return;
        const start = Math.max(0, Math.round(target.start * rate));
        const end = Math.min(vocal.length, Math.round(target.end * rate));
        if ((end - start) / rate < MIN_TARGET_SEC) return;
        const measured = segmentMidiOf(vocal, rate, start, end);
        if (measured === null) return;
        const cents = (target.midi - measured) * 100;
        // 超过 ±200 音分多半是检测翻八度或整句换了唱法：不硬拉（按计划写明）。
        if (Math.abs(cents) > MAX_CORRECT_CENTS) return;
        if (Math.abs(cents) < 8) return;
        const appliedCents = cents * strength;
        // 音分 → 频率比：12 个半音一个八度，1 半音 = 100 音分。
        const ratio = Math.pow(2, appliedCents / 1200);
        const shifted = shiftSegment(vocal, start, end, ratio, rate);
        // 段内替换；两端短交叉由 shiftSegment 的淡入淡出与原来的干声衔接。
        for (let i = 0; i < shifted.length; i += 1) out[start + i] = shifted[i];
        applied += 1;
    });

    if (applied > 0) console.info(`[Karaoke] 修音：${applied} 段 · 强度 ${Math.round(strength * 100)}%`);
    return out;
};

/** 从音符谱 + 歌词行取修音目标：每个音符归到覆盖它中点的正文行。 */
export const correctTargetsOf = (
    notes: readonly { start: number; end: number; midi: number }[],
    lines: readonly { start: number; end: number; index: number }[],
): CorrectTarget[] => notes.map((note) => {
    const center = (note.start + note.end) / 2;
    const line = lines.find(item => center >= item.start && center <= item.end);
    return { start: note.start, end: note.end, midi: note.midi, line: line?.index ?? null };
});
