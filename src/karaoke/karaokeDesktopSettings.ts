import { create } from 'zustand';

// src/karaoke/karaokeDesktopSettings.ts
// K 歌的桌面专属设置（主进程 electron-store）：独占音频。只在 Electron/Windows 下有意义，
// 值经 preload IPC 读写；web 版或旧客户端拿不到接口时保持 false，设置行由调用方隐藏。

type KaraokeDesktopSettingsState = {
    exclusiveAudio: boolean;
    loadExclusiveAudio: () => Promise<void>;
    setExclusiveAudio: (on: boolean) => Promise<void>;
};

export const useKaraokeDesktopSettingsStore = create<KaraokeDesktopSettingsState>((set) => ({
    exclusiveAudio: false,
    loadExclusiveAudio: async () => {
        const value = await window.electron?.getKaraokeExclusiveAudio?.();
        if (typeof value === 'boolean') set({ exclusiveAudio: value });
    },
    setExclusiveAudio: async (on) => {
        const applied = await window.electron?.setKaraokeExclusiveAudio?.(on);
        if (applied !== false) set({ exclusiveAudio: on });
    },
}));
