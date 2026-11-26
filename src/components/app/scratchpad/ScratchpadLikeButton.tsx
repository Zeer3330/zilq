import React from 'react';
import { Heart } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { SongResult } from '../../../types';
import { useUnifiedSongLike } from '../../../hooks/useUnifiedSongLike';
import { pressUnifiedSongLike } from '../../../services/songLike/unifiedSongLike';

// src/components/app/scratchpad/ScratchpadLikeButton.tsx
// 行尾常驻的红心：和播放器、探索页同一颗——平台收藏与 Folia「我喜欢的音乐」一起进或一起出，
// 任一边点亮这里就填红，只是换了速记簿的方角按钮样式。

const ScratchpadLikeButton: React.FC<{ song: SongResult }> = ({ song }) => {
    const { t } = useTranslation();
    const liked = useUnifiedSongLike(song);
    const label = liked ? t('player.unlike') : t('player.like');

    return (
        <button
            type="button"
            className="scratchpad-icon-button scratchpad-like-button"
            data-scratchpad-action="like"
            title={label}
            aria-label={label}
            aria-pressed={liked}
            style={liked ? { color: 'var(--scratchpad-like)' } : undefined}
            onClick={event => {
                if (event.detail > 0) event.currentTarget.blur();
                pressUnifiedSongLike(song);
            }}
        >
            <Heart aria-hidden="true" fill={liked ? 'currentColor' : 'none'} />
        </button>
    );
};

export default ScratchpadLikeButton;
