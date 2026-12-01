import { useEffect, useRef } from 'react';
import { selectDisplaySong, usePlaybackStore } from '../stores/usePlaybackStore';
import { songKeyOf, useVideoBackgroundStore } from './videoBackgroundStore';

// src/videoBackground/useVideoBackgroundSync.ts
// 跟着播放器走：切歌（含连点切歌）后晚 500ms 再解析，中间又切了就只解析最后那一首；
// 关掉功能时立刻清空状态，避免已解析的地址还挂着。

const RESOLVE_DELAY_MS = 500;

export const useVideoBackgroundSync = () => {
    const enabled = useVideoBackgroundStore((state) => state.enabled);
    const song = usePlaybackStore(selectDisplaySong);
    const songKey = songKeyOf(song);
    const songRef = useRef(song);
    songRef.current = song;

    useEffect(() => {
        if (!enabled) {
            useVideoBackgroundStore.getState().clear();
            return;
        }
        if (!songKey) {
            useVideoBackgroundStore.getState().clear();
            return;
        }
        const timer = window.setTimeout(() => {
            void useVideoBackgroundStore.getState().resolveForSong(songRef.current);
        }, RESOLVE_DELAY_MS);
        return () => window.clearTimeout(timer);
    }, [enabled, songKey]);
};
