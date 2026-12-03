import React, { useEffect, useRef } from 'react';
import { PlayerState } from '../types';
import { currentTime } from '../stores/motionSignals';
import { selectDisplayPlayerState, selectDisplaySong, usePlaybackStore } from '../stores/usePlaybackStore';
import { useVideoBackgroundStore } from './videoBackgroundStore';

// src/videoBackground/MvBackgroundLayer.tsx
// 播放页的「视频背景」：歌词后面的那条 MV（静音、纯视频轨）。位置跟歌曲进度走（含音画偏移），
// 暂停/继续跟播放器一致，慢漂移每 2 秒校一次，时钟跳变（seek / 切歌）立刻对齐。
//
// 挂在 VisualizerBackdrop 里、和内置视频图层同一层：背景之上、歌词之下。窗口模式时这里只负责
// 解析（把状态准备好），不画东西。

const DRIFT_CHECK_MS = 2000;
const DRIFT_TOLERANCE_SEC = 0.35;
/** 两次 tick 之间时钟跳这么远就是 seek 或切歌，不是正常播放。 */
const CLOCK_JUMP_SEC = 1;

interface MvBackgroundLayerProps {
    /** 壳层的暂停信号（窗口隐藏等）：音乐在放也不动。 */
    paused: boolean;
    /** 背景是否该画（源图片铺满时由外层关掉）。 */
    visible: boolean;
}

const MvBackgroundLayer: React.FC<MvBackgroundLayerProps> = ({ paused, visible }) => {
    const videoRef = useRef<HTMLVideoElement | null>(null);
    const pausedRef = useRef(paused);
    pausedRef.current = paused;
    const alignRef = useRef<() => void>(() => {});

    const enabled = useVideoBackgroundStore((state) => state.enabled);
    const mode = useVideoBackgroundStore((state) => state.mode);
    const opacity = useVideoBackgroundStore((state) => state.opacity);
    const fit = useVideoBackgroundStore((state) => state.fit);
    const blurPx = useVideoBackgroundStore((state) => state.blurPx);
    const offsetMs = useVideoBackgroundStore((state) => state.offsetMs);
    const followPlayback = useVideoBackgroundStore((state) => state.followPlayback);
    const status = useVideoBackgroundStore((state) => state.status);

    const statusUrl = status.phase === 'ready' ? status.url : '';
    const offsetSec = offsetMs / 1000;

    // 重取出错视频的地址时 phase 会短暂回到 searching：留着上一帧，别把画面拔掉再放回来。
    const lastUrlRef = useRef('');
    useEffect(() => {
        if (statusUrl) lastUrlRef.current = statusUrl;
        else if (status.phase === 'failed') lastUrlRef.current = '';
    }, [statusUrl, status.phase]);
    const url = statusUrl || (status.phase === 'searching' ? lastUrlRef.current : '');
    const drawable = enabled && visible && mode !== 'window' && Boolean(url);

    useEffect(() => {
        const video = videoRef.current;
        if (!drawable || !video) return;

        /** 把画面挪到歌曲进度（含偏移），超出视频长度就从头起，短循环也连续。 */
        const align = () => {
            if (!followPlayback) return;
            // 壳层暂停时时钟还在走，跟着它只会把停住的画面反复 seek；解除暂停时再对一次。
            if (pausedRef.current && selectDisplayPlayerState(usePlaybackStore.getState()) === PlayerState.PLAYING) return;
            if (!Number.isFinite(video.duration) || video.duration <= 0 || video.seeking) return;
            const raw = currentTime.get() + offsetSec;
            const target = ((raw % video.duration) + video.duration) % video.duration;
            if (Math.abs(video.currentTime - target) > DRIFT_TOLERANCE_SEC) video.currentTime = target;
        };

        const followState = () => {
            const playing = selectDisplayPlayerState(usePlaybackStore.getState()) === PlayerState.PLAYING;
            if (followPlayback && playing && !pausedRef.current) void video.play().catch(() => {});
            else video.pause();
        };

        const onMetadata = () => {
            align();
            followState();
        };

        alignRef.current = align;
        video.addEventListener('loadedmetadata', onMetadata);
        if (video.readyState >= HTMLMediaElement.HAVE_METADATA) onMetadata();

        const unsubscribeStore = usePlaybackStore.subscribe((state, previous) => {
            if (selectDisplayPlayerState(state) !== selectDisplayPlayerState(previous)) followState();
        });
        let lastClock = currentTime.get();
        const unsubscribeClock = currentTime.on('change', (value) => {
            if (Math.abs(value - lastClock) > CLOCK_JUMP_SEC) align();
            lastClock = value;
        });
        const drift = window.setInterval(align, DRIFT_CHECK_MS);

        return () => {
            window.clearInterval(drift);
            unsubscribeClock();
            unsubscribeStore();
            video.removeEventListener('loadedmetadata', onMetadata);
            video.pause();
        };
    }, [drawable, url, followPlayback, offsetSec]);

    // 壳层暂停/继续：只动 play/pause，不动位置。
    useEffect(() => {
        const video = videoRef.current;
        if (!drawable || !video) return;
        if (paused || !followPlayback) {
            video.pause();
        } else if (selectDisplayPlayerState(usePlaybackStore.getState()) === PlayerState.PLAYING) {
            alignRef.current();
            void video.play().catch(() => {});
        }
    }, [drawable, paused, followPlayback]);

    if (!drawable || !url) return null;

    return (
        <video
            ref={videoRef}
            key={url}
            src={url}
            muted
            playsInline
            preload="auto"
            aria-hidden
            // 画面出不来（代理取不到流、地址过期、编码不支持）：让 store 换一次地址，别停在黑屏。
            onError={() => {
                void useVideoBackgroundStore.getState().retryPlayback(
                    selectDisplaySong(usePlaybackStore.getState()),
                    url,
                    videoRef.current?.error?.code,
                );
            }}
            className="absolute inset-0 h-full w-full pointer-events-none"
            style={{
                opacity,
                objectFit: fit,
                filter: blurPx > 0 ? `blur(${blurPx}px)` : undefined,
            }}
        />
    );
};

export default MvBackgroundLayer;
