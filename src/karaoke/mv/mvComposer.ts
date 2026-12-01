import type { Line } from '../../types';

// src/karaoke/mv/mvComposer.ts
// MV 画面合成：固定 16:9 画布上画封面底色、歌名、当前这句歌词与进度。
// 只做「一帧怎么画」和「某一秒该显示哪句」，时间轴与录制在 mvRecorder 里；这里不碰 MediaRecorder，可单测。

export type MvLayout = {
    width: number;
    height: number;
    /** 封面占的上半区高度（留出歌词与进度）。 */
    coverHeight: number;
    titleY: number;
    lyricY: number;
    progressY: number;
};

export const mvLayoutOf = (width: number, height: number): MvLayout => ({
    width,
    height,
    coverHeight: Math.round(height * 0.62),
    titleY: Math.round(height * 0.68),
    lyricY: Math.round(height * 0.82),
    progressY: Math.round(height * 0.93),
});

/** 歌词行按开始时间排好的时间轴：某一刻显示哪一句用二分查，不逐帧扫全表。 */
export const mvLineAt = (lines: readonly Line[], timeSec: number): Line | null => {
    if (lines.length === 0) return null;
    let low = 0;
    let high = lines.length - 1;
    let found: Line | null = null;
    while (low <= high) {
        const mid = (low + high) >> 1;
        const line = lines[mid];
        if (line.startTime <= timeSec) {
            found = line;
            low = mid + 1;
        } else {
            high = mid - 1;
        }
    }
    // 只有还在这一句的区间里（或下一句开口前的小间隙）才继续显示，间奏时换成歌名。
    if (!found) return null;
    if (timeSec > found.endTime + 0.6) return null;
    return found;
};

export type MvFrameState = {
    title: string;
    artist: string;
    lyric: string | null;
    progress: number;
    score: number | null;
};

/**
 * 画一帧。`cover` 是已加载好的封面（没有就画渐变），绘制顺序：底 → 封面（模糊压暗）→ 标题 → 歌词 → 进度。
 * 纯 Canvas 2D 调用，尺寸全部来自 layout；录制时每帧都走它，别在这里分配大对象。
 */
export const drawMvFrame = (
    ctx: CanvasRenderingContext2D,
    layout: MvLayout,
    state: MvFrameState,
    cover: CanvasImageSource | null,
): void => {
    const { width, height } = layout;
    ctx.save();
    ctx.fillStyle = '#0b0d12';
    ctx.fillRect(0, 0, width, height);
    if (cover) {
        ctx.save();
        ctx.filter = 'blur(2px) brightness(0.55)';
        const scale = Math.max(width / 1280, layout.coverHeight / 720);
        const drawWidth = 1280 * scale;
        const drawHeight = 720 * scale;
        ctx.drawImage(cover, (width - drawWidth) / 2, (layout.coverHeight - drawHeight) / 2, drawWidth, drawHeight);
        ctx.restore();
    } else {
        const gradient = ctx.createLinearGradient(0, 0, width, layout.coverHeight);
        gradient.addColorStop(0, '#1b2a4a');
        gradient.addColorStop(1, '#331f3f');
        ctx.fillStyle = gradient;
        ctx.fillRect(0, 0, width, layout.coverHeight);
    }
    // 封面下缘压黑，歌词才有对比度。
    const fade = ctx.createLinearGradient(0, layout.coverHeight - height * 0.18, 0, layout.coverHeight);
    fade.addColorStop(0, 'rgba(11,13,18,0)');
    fade.addColorStop(1, '#0b0d12');
    ctx.fillStyle = fade;
    ctx.fillRect(0, layout.coverHeight - height * 0.18, width, height * 0.18);

    ctx.textAlign = 'center';
    ctx.fillStyle = '#ffffff';
    ctx.font = `600 ${Math.round(height * 0.045)}px "Microsoft YaHei", sans-serif`;
    ctx.fillText(state.title, width / 2, layout.titleY);
    ctx.fillStyle = 'rgba(255,255,255,0.6)';
    ctx.font = `${Math.round(height * 0.026)}px "Microsoft YaHei", sans-serif`;
    ctx.fillText(state.artist, width / 2, layout.titleY + height * 0.05);

    ctx.fillStyle = state.lyric ? '#ffffff' : 'rgba(255,255,255,0.35)';
    ctx.font = `500 ${Math.round(height * 0.055)}px "Microsoft YaHei", sans-serif`;
    ctx.fillText(state.lyric ?? state.title, width / 2, layout.lyricY);

    const barWidth = width * 0.72;
    const barLeft = (width - barWidth) / 2;
    ctx.fillStyle = 'rgba(255,255,255,0.16)';
    ctx.fillRect(barLeft, layout.progressY, barWidth, 4);
    ctx.fillStyle = '#6fe3bd';
    ctx.fillRect(barLeft, layout.progressY, barWidth * Math.max(0, Math.min(1, state.progress)), 4);

    if (state.score !== null) {
        ctx.textAlign = 'right';
        ctx.fillStyle = '#ffd98a';
        ctx.font = `700 ${Math.round(height * 0.05)}px "Microsoft YaHei", sans-serif`;
        ctx.fillText(String(Math.round(state.score)), width - 40, layout.coverHeight - 32);
    }
    ctx.restore();
};
