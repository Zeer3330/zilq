import type { Line } from '../../types';
import { drawMvFrame, mvLayoutOf, mvLineAt, type MvFrameState } from './mvComposer';

// src/karaoke/mv/mvRecorder.ts
// MV 录制：把成品混音当音轨、把合成画面接到 canvas.captureStream，用 MediaRecorder 录成 WebM。
// 音画都从同一个 AudioContext 时钟推进（不是墙钟），录出来的口型与歌词才同步。

export type MvRequest = {
    audio: AudioBuffer;
    title: string;
    artist: string;
    lines: readonly Line[];
    score: number | null;
    coverUrl?: string | null;
    onProgress?: (fraction: number) => void;
};

const WIDTH = 1280;
const HEIGHT = 720;
const FPS = 30;

const loadImage = (url: string): Promise<HTMLImageElement | null> => new Promise((resolve) => {
    const image = new Image();
    image.crossOrigin = 'anonymous';
    image.onload = () => resolve(image);
    image.onerror = () => resolve(null);
    image.src = url;
});

/**
 * 录一遍 MV，返回 WebM Blob。音频播完（或 10 分钟内）就停；调用方负责把 Blob 交给导出流程。
 * 编码器不支持时抛错，由调用方提示（不静默降级成无声视频）。
 */
export const recordMv = async (request: MvRequest): Promise<Blob> => {
    const canvas = document.createElement('canvas');
    canvas.width = WIDTH;
    canvas.height = HEIGHT;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D is unavailable');

    const audioContext = new AudioContext();
    const destination = audioContext.createMediaStreamDestination();
    const source = audioContext.createBufferSource();
    source.buffer = request.audio;
    source.connect(destination);

    const stream = canvas.captureStream(FPS);
    destination.stream.getAudioTracks().forEach(track => stream.addTrack(track));
    const mimeType = ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm']
        .find(candidate => typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(candidate));
    if (!mimeType) throw new Error('MediaRecorder cannot encode WebM here');

    const recorder = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: 6_000_000 });
    const chunks: BlobPart[] = [];
    recorder.ondataavailable = (event) => { if (event.data.size > 0) chunks.push(event.data); };

    const layout = mvLayoutOf(WIDTH, HEIGHT);
    const cover = request.coverUrl ? await loadImage(request.coverUrl) : null;
    const durationSec = request.audio.duration;

    const finished = new Promise<Blob>((resolve) => {
        recorder.onstop = () => resolve(new Blob(chunks, { type: mimeType }));
    });

    let frameHandle = 0;
    const draw = () => {
        const time = Math.max(0, audioContext.currentTime - startedAt);
        const line = mvLineAt(request.lines, time);
        const state: MvFrameState = {
            title: request.title,
            artist: request.artist,
            lyric: line?.fullText ?? null,
            progress: durationSec > 0 ? time / durationSec : 0,
            score: request.score,
        };
        drawMvFrame(ctx, layout, state, cover);
        request.onProgress?.(Math.min(1, state.progress));
        if (time < durationSec) frameHandle = requestAnimationFrame(draw);
    };

    const startedAt = audioContext.currentTime + 0.05;
    source.start(audioContext.currentTime + 0.05);
    frameHandle = requestAnimationFrame(draw);
    recorder.start(1000);

    return new Promise<Blob>((resolve, reject) => {
        let stopped = false;
        const stop = () => {
            if (stopped) return;
            stopped = true;
            cancelAnimationFrame(frameHandle);
            try {
                recorder.stop();
            } catch (error) {
                reject(error instanceof Error ? error : new Error(String(error)));
                void audioContext.close();
                return;
            }
            void finished.then(resolve).finally(() => { void audioContext.close(); });
        };
        source.onended = stop;
        // 兜底：个别浏览器 onended 不触发，按音频时长收尾。
        window.setTimeout(stop, (durationSec + 2) * 1000);
    });
};
