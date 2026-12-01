import { useEffect, useRef } from 'react';
import { useImmersivePlaybackStore } from '../../../stores/useImmersivePlaybackStore';
import { useAppViewStore } from '../../../stores/useAppViewStore';

// src/components/app/playback/useImmersivePlaybackController.ts
// 沉浸播放的两件「有副作用」的事，挂一次就够（App 里调用）：
//
// 1. 进出全屏、收起/放回播放页面板。进之前窗口是不是已经全屏、面板开没开都记下来，退出时原样还回去：
//    本来就是全屏的，退出沉浸不该把用户踢出全屏。
// 2. Esc 退出；鼠标一动就在左上角把退出按钮露出来，停手 2.6 秒自己收。

const EXIT_HINT_MS = 2600;

export const useImmersivePlaybackController = () => {
    const isImmersive = useImmersivePlaybackStore(state => state.isImmersive);
    const session = useRef<{ panelOpen: boolean; enteredFullscreen: boolean } | null>(null);

    useEffect(() => {
        if (isImmersive) {
            const view = useAppViewStore.getState();
            const panelOpen = view.isPanelOpen;
            session.current = { panelOpen, enteredFullscreen: false };
            if (panelOpen) view.setIsPanelOpen(false);

            const bridge = window.electron;
            if (!bridge) return undefined;
            let cancelled = false;
            void (async () => {
                const alreadyFullscreen = await bridge.isWindowFullscreen().catch(() => false);
                // 这段时间里用户可能已经退出了：退出时那条分支已经跑过，别再进全屏
                if (cancelled || !useImmersivePlaybackStore.getState().isImmersive) return;
                if (alreadyFullscreen) return;
                const entered = await bridge.toggleFullscreenWindow().catch(() => false);
                if (entered && session.current) session.current.enteredFullscreen = true;
            })();
            return () => {
                cancelled = true;
            };
        }

        const saved = session.current;
        session.current = null;
        if (saved?.panelOpen) useAppViewStore.getState().setIsPanelOpen(true);
        if (saved?.enteredFullscreen) void window.electron?.toggleFullscreenWindow().catch(() => false);
        return undefined;
    }, [isImmersive]);

    useEffect(() => {
        if (!isImmersive) return undefined;
        const store = () => useImmersivePlaybackStore.getState();
        let hideTimer = 0;
        const reveal = () => {
            store().setExitHintVisible(true);
            window.clearTimeout(hideTimer);
            hideTimer = window.setTimeout(() => store().setExitHintVisible(false), EXIT_HINT_MS);
        };
        const onKeyDown = (event: KeyboardEvent) => {
            if (event.key !== 'Escape') return;
            event.preventDefault();
            store().exit();
        };
        // 捕获阶段先拿到 Esc：设置弹窗之类开着的时候，退出沉浸仍然是最外层的动作。
        window.addEventListener('keydown', onKeyDown, true);
        window.addEventListener('pointermove', reveal, { passive: true });
        reveal();
        return () => {
            window.clearTimeout(hideTimer);
            window.removeEventListener('keydown', onKeyDown, true);
            window.removeEventListener('pointermove', reveal);
        };
    }, [isImmersive]);
};
