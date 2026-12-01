// src/karaoke/record/clipRange.ts
// 成品区间 = 这一场「开始录制 → 点完成」的录音段，不按唱到最后一句自动截尾。
// 全民K歌 / 酷狗唱唱的默认作品也是录到点完成为止；选段和剪切是另外的显式功能。
// 前奏/尾奏没唱的部分留在成品里（伴奏照常走，人声是静音），作品时长与录制时长一致。

export type ClipRange = { start: number; end: number };

export type ClipRangeInput = {
    /** 第一段录音的起点（原曲秒），麦克风真正开始收声的那一刻。 */
    spanStart: number;
    /** 最后一段录音的终点，即点「完成」时播放头的位置。 */
    spanEnd: number;
    durationSec: number;
};

export const clipRangeOf = (input: ClipRangeInput): ClipRange => {
    const { spanStart, spanEnd, durationSec } = input;
    const start = Math.max(0, Math.min(spanStart, Math.max(0, durationSec - 0.1)));
    return { start, end: Math.min(durationSec, Math.max(start + 0.1, spanEnd)) };
};
