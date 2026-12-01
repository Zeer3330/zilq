import { create } from 'zustand';

// src/karaoke/karaokeStageStore.ts
// K 歌舞台侧窗的「视图状态」。它和会话状态（useKaraokeStore.karaokeActive）是两份：
// 收回、悬停、离开面板只改这里，绝不碰会话 —— 只有退出按钮、底栏麦克风、结算完成才结束会话。

export type KaraokeStageView = 'expanded' | 'slim' | 'collapsed';
export type KaraokeDrawer = 'monitor' | 'mixer' | 'mv' | null;

export type KaraokeStageState = {
    view: KaraokeStageView;
    pinned: boolean;
    drawer: KaraokeDrawer;
    setView: (view: KaraokeStageView) => void;
    setPinned: (pinned: boolean) => void;
    togglePinned: () => void;
    setDrawer: (drawer: KaraokeDrawer) => void;
    reset: () => void;
};

export const useKaraokeStageStore = create<KaraokeStageState>((set) => ({
    view: 'expanded',
    pinned: false,
    drawer: null,
    setView: (view) => set({ view }),
    setPinned: (pinned) => set({ pinned }),
    togglePinned: () => set(state => ({ pinned: !state.pinned })),
    setDrawer: (drawer) => set(state => ({ drawer: state.drawer === drawer ? null : drawer })),
    reset: () => set({ view: 'expanded', pinned: false, drawer: null }),
}));
