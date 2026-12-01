import React from 'react';
import { Mic2, Play } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import type { SongResult } from '../../../../types';
import type { KaraokeRecentEntry } from '../../../../karaoke/karaokeRecent';

// src/components/app/home/karaoke/KaraokeRecentCards.tsx
// 「最近唱过」的卡片行：封面方卡 + 歌名 + 歌手（形态照探索页的竖卡），指上去才浮出「播放」与「K歌」两个圆钮。
// 点卡片本身不做事：这一页的主操作是唱，播放是次操作，让两个按钮各管一件事比整块猜测更清楚。

const coverOf = (song: SongResult): string | null => song.album?.coverUrl ?? null;
const artistsOf = (song: SongResult): string => song.artists?.map(artist => artist.name).join(' / ') || '';

const KaraokeRecentCards: React.FC<{
    entries: readonly KaraokeRecentEntry[];
    busyKey: string | null;
    onPick: (song: SongResult, sing: boolean) => void;
}> = ({ entries, busyKey, onPick }) => {
    const { t } = useTranslation();
    return (
        <div className="krec-row" data-testid="karaoke-recent-cards">
            {entries.map((entry) => {
                const { song } = entry;
                const cover = coverOf(song);
                const busy = busyKey === String(song.id);
                const artists = artistsOf(song);
                return (
                    <div className="krec-card" key={`${song.id}`} data-song-key={song.id}>
                        <div className="krec-cover">
                            {cover
                                ? <img src={cover} alt="" loading="lazy" />
                                : <span className="krec-cover-fallback" aria-hidden="true" />}
                            <div className="krec-actions">
                                <button
                                    type="button"
                                    onClick={() => onPick(song, false)}
                                    disabled={busy}
                                    title={t('karaoke.feedPlay')}
                                    aria-label={`${t('karaoke.feedPlay')} ${song.name}`}
                                >
                                    <Play size={15} fill="currentColor" strokeWidth={0} />
                                </button>
                                <button
                                    type="button"
                                    onClick={() => onPick(song, true)}
                                    disabled={busy}
                                    title={t('karaoke.feedSing')}
                                    aria-label={`${t('karaoke.feedSing')} ${song.name}`}
                                >
                                    <Mic2 size={15} strokeWidth={2} />
                                </button>
                            </div>
                        </div>
                        <div className="krec-name" title={song.name}>{song.name}</div>
                        <div className="krec-artist" title={artists}>{artists}</div>
                    </div>
                );
            })}
        </div>
    );
};

export default KaraokeRecentCards;
