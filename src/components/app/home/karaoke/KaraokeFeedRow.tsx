import React from 'react';
import { useTranslation } from 'react-i18next';

import type { SongResult } from '../../../../types';
import type { KaraokePoolKey } from '../../../../library/core/karaoke/karaokeFeed';

// src/components/app/home/karaoke/KaraokeFeedRow.tsx
// 推荐/搜索共用的一行：封面 44 + 歌名 + 歌手 + 专辑名 + 播放/唱两个动作。
// 平台来源不进这一列：搜索结果的平台由结果区上方的二级导航表达，推荐池的来源在失败提示里点名。
// 视觉取实机基线：透明行、hover white/5、分隔 white/5，不用舞台的粉。

export const KARAOKE_POOL_LABEL_KEYS: Record<KaraokePoolKey, string> = {
    'kugou:recent': 'karaoke.feedPoolKugouRecent',
    'kugou:liked': 'karaoke.feedPoolKugouLiked',
    'netease:recent': 'karaoke.feedPoolNeteaseRecent',
    'netease:liked': 'karaoke.feedPoolNeteaseLiked',
};

const coverOf = (song: SongResult): string | null => (
    song.album?.coverUrl ?? null
);

const artistsOf = (song: SongResult): string => (
    song.artists?.map(artist => artist.name).join(' / ') || ''
);

const albumOf = (song: SongResult): string => song.album?.name ?? '';

const KaraokeFeedRow: React.FC<{
    song: SongResult;
    onSing: () => void;
    onPlay: () => void;
    busy?: boolean;
}> = ({ song, onSing, onPlay, busy }) => {
    const { t } = useTranslation();
    const cover = coverOf(song);
    const album = albumOf(song);
    return (
        <div className="kfeed-row" data-testid="karaoke-feed-row" data-song-key={song.id}>
            {cover ? <img className="kfeed-cover" src={cover} alt="" /> : <span className="kfeed-cover kfeed-cover-fallback" aria-hidden="true" />}
            <span className="kfeed-name">{song.name}</span>
            <span className="kfeed-artist">{artistsOf(song)}</span>
            <span className="kfeed-album">{album}</span>
            <button className="kfeed-action" onClick={onPlay} disabled={busy}>{t('karaoke.feedPlay')}</button>
            <button className="kfeed-action kfeed-action-sing" onClick={onSing} disabled={busy}>{t('karaoke.feedSing')}</button>
        </div>
    );
};

export default KaraokeFeedRow;
