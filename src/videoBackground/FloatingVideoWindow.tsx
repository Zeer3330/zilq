import React, { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { GripHorizontal, ListVideo, X } from 'lucide-react';
import { PlayerState } from '../types';
import { currentTime } from '../stores/motionSignals';
import { selectDisplayPlayerState, selectDisplaySong, usePlaybackStore } from '../stores/usePlaybackStore';
import { parseMvId } from './mvSources';
import { useVideoBackgroundStore } from './videoBackgroundStore';

// src/videoBackground/FloatingVideoWindow.tsx
// 「视频背景」的小窗形态：可拖动的常驻小窗，位置拖到哪记到哪，大小三档（设置里选）。
// 画面跟歌曲进度走（含音画偏移），暂停/继续跟播放器；B 站纯视频轨、音乐 MV 混流，一律静音。

const DRIFT_CHECK_MS = 2000;
const DRIFT_TOLERANCE_SEC = 0.35;
const CLOCK_JUMP_SEC = 1;

/** 三档大小占视口宽度的比例。 */
const SIZE_RATIO = { small: 0.22, medium: 0.32, large: 0.44 } as const;

const MARGIN = 16;

const clampPos = (x: number, y: number, width: number, height: number) => ({
    x: Math.min(Math.max(MARGIN, x), Math.max(MARGIN, window.innerWidth - width - MARGIN)),
    y: Math.min(Math.max(MARGIN, y), Math.max(MARGIN, window.innerHeight - height - MARGIN)),
});

const FloatingVideoWindow: React.FC = () => {
    const { t } = useTranslation();
    const enabled = useVideoBackgroundStore(s => s.enabled);
    const mode = useVideoBackgroundStore(s => s.mode);
    const size = useVideoBackgroundStore(s => s.size);
    const opacity = useVideoBackgroundStore(s => s.opacity);
    const blurPx = useVideoBackgroundStore(s => s.blurPx);
    const offsetMs = useVideoBackgroundStore(s => s.offsetMs);
    const followPlayback = useVideoBackgroundStore(s => s.followPlayback);
    const status = useVideoBackgroundStore(s => s.status);
    const windowPos = useVideoBackgroundStore(s => s.windowPos);
    const setWindowPos = useVideoBackgroundStore(s => s.setWindowPos);
    const setPickerOpen = useVideoBackgroundStore(s => s.setPickerOpen);

    const videoRef = useRef<HTMLVideoElement | null>(null);
    const alignRef = useRef<() => void>(() => {});
    const dragRef = useRef<{ dx: number; dy: number; w: number; h: number } | null>(null);
    const [hidden, setHidden] = useState(false);
    const [box, setBox] = useState<{ w: number; h: number }>({ w: 0, h: 0 });
    /** 拖动过程中的临时位置：只在松手时写回 store，免得每一帧都落 localStorage。 */
    const [dragPos, setDragPos] = useState<{ x: number; y: number } | null>(null);

    const statusUrl = status.phase === 'ready' ? status.url : '';
    const offsetSec = offsetMs / 1000;

    // 重取出错视频的地址时 phase 会短暂回到 searching：小窗别跟着消失（也会把用户关掉的小窗弹回来）。
    const lastUrlRef = useRef('');
    useEffect(() => {
        if (statusUrl) lastUrlRef.current = statusUrl;
        else if (status.phase === 'failed') lastUrlRef.current = '';
    }, [statusUrl, status.phase]);
    const url = statusUrl || (status.phase === 'searching' ? lastUrlRef.current : '');
    const active = enabled && mode !== 'background' && Boolean(url) && !hidden;

    // 尺寸跟着视口和档位走；位置没记过就落在右下角。
    useEffect(() => {
        const compute = () => {
            const w = Math.round(window.innerWidth * SIZE_RATIO[size]);
            setBox({ w, h: Math.round((w * 9) / 16) });
        };
        compute();
        window.addEventListener('resize', compute);
        return () => window.removeEventListener('resize', compute);
    }, [size]);

    const storedPos = windowPos
        ? clampPos(windowPos.x, windowPos.y, box.w, box.h)
        : { x: Math.max(MARGIN, window.innerWidth - box.w - MARGIN), y: Math.max(MARGIN, window.innerHeight - box.h - 120) };
    const pos = dragPos ?? storedPos;

    // 拖：标题条上按下，移动时按视口夹住；松手才写盘，拖动过程只在本地 React 状态里。
    useEffect(() => {
        const onMove = (event: PointerEvent) => {
            const drag = dragRef.current;
            if (!drag) return;
            setDragPos(clampPos(event.clientX - drag.dx, event.clientY - drag.dy, drag.w, drag.h));
        };
        const onUp = () => {
            if (!dragRef.current) return;
            dragRef.current = null;
            setDragPos(current => {
                if (current) setWindowPos(current);
                return null;
            });
        };
        window.addEventListener('pointermove', onMove);
        window.addEventListener('pointerup', onUp);
        return () => {
            window.removeEventListener('pointermove', onMove);
            window.removeEventListener('pointerup', onUp);
        };
    }, [setWindowPos]);

    useEffect(() => {
        setHidden(false);
    }, [url]);

    useEffect(() => {
        const video = videoRef.current;
        if (!active || !video) return;

        const align = () => {
            if (!followPlayback) return;
            if (!Number.isFinite(video.duration) || video.duration <= 0 || video.seeking) return;
            const raw = currentTime.get() + offsetSec;
            const target = ((raw % video.duration) + video.duration) % video.duration;
            if (Math.abs(video.currentTime - target) > DRIFT_TOLERANCE_SEC) video.currentTime = target;
        };
        const followState = () => {
            const playing = selectDisplayPlayerState(usePlaybackStore.getState()) === PlayerState.PLAYING;
            if (followPlayback && playing) void video.play().catch(() => {});
            else video.pause();
        };

        alignRef.current = align;
        const onMetadata = () => {
            align();
            followState();
        };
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
    }, [active, url, followPlayback, offsetSec]);

    if (!active) return null;

    const startDrag = (event: React.PointerEvent) => {
        dragRef.current = {
            dx: event.clientX - storedPos.x,
            dy: event.clientY - storedPos.y,
            w: box.w,
            h: box.h,
        };
        setDragPos(storedPos);
        (event.currentTarget as HTMLElement).setPointerCapture?.(event.pointerId);
    };

    return (
        <div
            className="fixed z-40 overflow-hidden rounded-xl border border-white/15 bg-black/70 shadow-[0_18px_48px_rgba(0,0,0,0.55)]"
            style={{ left: pos.x, top: pos.y, width: box.w, height: box.h, opacity }}
        >
            <video
                ref={videoRef}
                key={url}
                src={url}
                muted
                playsInline
                preload="auto"
                className="absolute inset-0 h-full w-full object-cover"
                style={{ filter: blurPx > 0 ? `blur(${blurPx}px)` : undefined }}
                // 和背景层一样：画面出不来就让 store 换一次地址。
                onError={() => {
                    void useVideoBackgroundStore.getState().retryPlayback(
                        selectDisplaySong(usePlaybackStore.getState()),
                        url,
                        videoRef.current?.error?.code,
                    );
                }}
            />
            <div
                className="absolute inset-x-0 top-0 flex h-7 cursor-grab items-center gap-1.5 bg-gradient-to-b from-black/70 to-transparent px-2 text-[11px] text-white/85 active:cursor-grabbing"
                onPointerDown={startDrag}
                title={status.title || parseMvId(status.bvid).id}
            >
                <GripHorizontal size={12} className="shrink-0 opacity-70" />
                <span className="min-w-0 flex-1 truncate">{status.title || parseMvId(status.bvid).id}</span>
                <button
                    type="button"
                    className="flex h-5 w-5 items-center justify-center rounded text-white/70 hover:bg-white/15 hover:text-white"
                    title={t('videoBackground.windowPick')}
                    onClick={() => setPickerOpen(true)}
                >
                    <ListVideo size={12} />
                </button>
                <button
                    type="button"
                    className="flex h-5 w-5 items-center justify-center rounded text-white/70 hover:bg-white/15 hover:text-white"
                    title={t('videoBackground.windowHide')}
                    onClick={() => setHidden(true)}
                >
                    <X size={12} />
                </button>
            </div>
        </div>
    );
};

export default FloatingVideoWindow;
