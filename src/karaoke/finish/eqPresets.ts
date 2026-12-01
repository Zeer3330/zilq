import type { ToneTriple } from '../record/vocalChain';

// src/karaoke/finish/eqPresets.ts
// 均衡器预设：三段音色（低架 160 Hz / 中峰 1 kHz / 高架 6 kHz）的增益，单位 dB。
// 做法与常见 Web Audio 均衡器一致（3 段就够区分听感，段数多了反而互相抵消）；
// 值是听感基线，完成页的「音色调节」再在这个基线上做低/高对冲的偏移。

export type EqPresetId = 'flat' | 'pop' | 'rock' | 'jazz' | 'ballad' | 'electronic' | 'country' | 'blues';

export type EqPreset = { id: EqPresetId; tone: ToneTriple };

export const EQ_PRESETS: readonly EqPreset[] = [
    { id: 'flat', tone: { low: 0, mid: 0, high: 0 } },
    // 流行：人声主体略提，低频收一点，高频提亮但不刺
    { id: 'pop', tone: { low: -1.5, mid: 1.5, high: 1 } },
    // 摇滚：中频推出来，低频收紧，高频加咬劲
    { id: 'rock', tone: { low: -1, mid: 2.5, high: 1.5 } },
    // 爵士：低频暖，中频让位，高频柔
    { id: 'jazz', tone: { low: 2, mid: -1, high: -1 } },
    // 慢歌：低频托底，中频不抢，高频收敛（齿音少）
    { id: 'ballad', tone: { low: 1.5, mid: 0, high: -2 } },
    // 电子：两头翘
    { id: 'electronic', tone: { low: 2.5, mid: -1.5, high: 2.5 } },
    // 乡村：中高频点亮，低频干净
    { id: 'country', tone: { low: -0.5, mid: 2, high: 1.5 } },
    // 蓝调：低频厚，中频温，高频暗
    { id: 'blues', tone: { low: 2.5, mid: 0.5, high: -1.5 } },
];

export const toneOf = (id: EqPresetId): ToneTriple => EQ_PRESETS.find(item => item.id === id)?.tone ?? { low: 0, mid: 0, high: 0 };

/** 音色调节（0..1，越低越闷、越高越亮）在预设基线上做低/高对冲，中频不动。 */
export const tiltTone = (base: ToneTriple, tilt: number): ToneTriple => {
    const amount = (Math.max(0, Math.min(1, tilt)) - 0.5) * 2; // -1..1
    return { low: base.low - amount * 2, mid: base.mid, high: base.high + amount * 2.5 };
};
