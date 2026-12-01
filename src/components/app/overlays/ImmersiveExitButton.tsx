import React from 'react';
import { Minimize2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useImmersivePlaybackStore } from '../../../stores/useImmersivePlaybackStore';

// src/components/app/overlays/ImmersiveExitButton.tsx
// 沉浸播放左上角那颗「退出沉浸播放」。进了沉浸先露一次，之后每次动鼠标再露，停手 2.6 秒自己收
// （时序在 useImmersivePlaybackController，这里只管画）。

const ImmersiveExitButton: React.FC = () => {
    const { t } = useTranslation();
    const isImmersive = useImmersivePlaybackStore(state => state.isImmersive);
    const isVisible = useImmersivePlaybackStore(state => state.isExitHintVisible);
    const exit = useImmersivePlaybackStore(state => state.exit);

    if (!isImmersive || !isVisible) return null;

    return (
        <button
            type="button"
            onClick={exit}
            title={t('ui.immersiveExit')}
            className="fixed left-4 top-4 z-[70] inline-flex items-center gap-2 rounded-full border border-white/15 bg-black/55 px-3.5 py-2 text-[12px] leading-none text-white/90 backdrop-blur-sm transition-colors hover:bg-black/75"
        >
            <Minimize2 size={14} />
            <span>{t('ui.immersiveExit')}</span>
        </button>
    );
};

export default ImmersiveExitButton;
