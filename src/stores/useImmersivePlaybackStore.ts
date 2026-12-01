import { create } from 'zustand';

// src/stores/useImmersivePlaybackStore.ts
// 沉浸播放：播放页只剩画面和歌词。播放条、胶囊上方那排控件、面板按钮都收起来，窗口进全屏。
//
// 只活在一次运行里，不落盘：这不是一个「偏好」，是一次临时状态，退出应用就回到普通播放页。
// 全屏与面板的进出由 useImmersivePlaybackController 做（它要读 Electron，且要记住进来之前的样子），
// 这里只存状态。

export type ImmersivePlaybackState = {
    isImmersive: boolean;
    /** 退出按钮此刻露不露：进入时露一下，之后每次移动鼠标再露，停手几秒自己收。 */
    isExitHintVisible: boolean;
    enter: () => void;
    exit: () => void;
    toggle: () => void;
    setExitHintVisible: (visible: boolean) => void;
};

export const useImmersivePlaybackStore = create<ImmersivePlaybackState>((set, get) => ({
    isImmersive: false,
    isExitHintVisible: false,
    enter: () => {
        if (get().isImmersive) return;
        set({ isImmersive: true, isExitHintVisible: true });
    },
    exit: () => {
        if (!get().isImmersive) return;
        set({ isImmersive: false, isExitHintVisible: false });
    },
    toggle: () => {
        if (get().isImmersive) get().exit();
        else get().enter();
    },
    setExitHintVisible: (visible) => {
        if (get().isExitHintVisible === visible) return;
        set({ isExitHintVisible: visible });
    },
}));
