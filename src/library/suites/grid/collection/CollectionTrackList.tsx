import React from 'react';
import { useTranslation } from 'react-i18next';
import { Disc3, Heart, ListEnd, ListPlus, Play } from 'lucide-react';
import type { SongResult } from '../../../../types';
import { getSongArtistLabel, getSongCoverUrl } from '../../../../services/onlineMusic/songMetadata';
import { getPlaybackSongKey } from '../../../../utils/appPlaybackGuards';
import { getSizedCoverUrl } from '../../../../utils/coverUrl';
import { useUnifiedSongLike } from '../../../../hooks/useUnifiedSongLike';
import { pressUnifiedSongLike } from '../../../../services/songLike/unifiedSongLike';
import { SelectionCheckbox } from '../../../../components/shared/SelectionCheckbox';

// src/library/suites/grid/collection/CollectionTrackList.tsx
// 集合页的「列表」形态：一行一首（序号、封面、歌名、歌手、专辑、时长），行上四颗动作
// 播放 / 下一首播放 / 添加到歌单 / 收藏。与网格形态共用同一份曲目、同一批回调，只换排版；
// 样式沿用集合页的取色变量，不另起一套皮肤。

const formatDuration = (durationMs?: number): string => {
    const total = Math.max(0, Math.round((durationMs || 0) / 1000));
    return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
};

const TrackRow: React.FC<{
    track: SongResult;
    index: number;
    isActive: boolean;
    onPlay: () => void;
    onPlayNext?: () => void;
    onSaveToPlaylist?: () => void;
    canSaveToPlaylist: boolean;
    /** 批量选择：给了就是选择模式，行首换成勾选框，点整行是选中而不是播放。 */
    isSelected?: boolean;
    onToggleSelect?: () => void;
}> = ({ track, index, isActive, onPlay, onPlayNext, onSaveToPlaylist, canSaveToPlaylist, isSelected, onToggleSelect }) => {
    const { t } = useTranslation();
    const liked = useUnifiedSongLike(track);
    const coverUrl = getSongCoverUrl(track);
    const artist = getSongArtistLabel(track) || '—';
    const album = track.album.name || '';

    return (
        <div
            data-collection-row={getPlaybackSongKey(track)}
            onClick={onToggleSelect}
            className={`group/row flex items-center gap-3 px-3 h-14 rounded-lg transition-colors cursor-pointer ${isSelected ? 'bg-black/10 dark:bg-white/10' : isActive ? 'bg-black/10 dark:bg-white/10' : 'hover:bg-black/5 dark:hover:bg-white/5'}`}
        >
            {onToggleSelect ? (
                <SelectionCheckbox checked={Boolean(isSelected)} onChange={onToggleSelect} label={track.name} />
            ) : (
                <span className="w-6 shrink-0 text-center text-xs tabular-nums opacity-40">{index + 1}</span>
            )}
            <div className="relative w-10 h-10 shrink-0 rounded overflow-hidden bg-zinc-200 dark:bg-zinc-800">
                {coverUrl
                    ? <img src={getSizedCoverUrl(coverUrl, 100)} alt="" loading="lazy" className="w-full h-full object-cover" />
                    : <span className="absolute inset-0 grid place-items-center opacity-30"><Disc3 size={16} /></span>}
            </div>
            <div className="flex-1 min-w-0">
                <div className="truncate text-sm font-medium">{track.name}</div>
                <div className="truncate text-xs opacity-50">{artist}</div>
            </div>
            <div className="hidden md:block w-[22%] shrink-0 truncate text-xs opacity-50" title={album}>{album || '—'}</div>
            <div className="w-12 shrink-0 text-right text-xs tabular-nums opacity-45">{formatDuration(track.durationMs)}</div>
            <div className="flex items-center gap-0.5 shrink-0" onClick={event => event.stopPropagation()}>
                <button type="button" onClick={onPlay} title={t('player.play')} aria-label={t('player.play')}
                    className="w-7 h-7 grid place-items-center rounded-md opacity-0 group-hover/row:opacity-100 focus:opacity-100 hover:bg-black/10 dark:hover:bg-white/10 transition-opacity">
                    <Play size={14} fill="currentColor" />
                </button>
                {onPlayNext && (
                    <button type="button" onClick={onPlayNext} title={t('queue.playNext')} aria-label={t('queue.playNext')}
                        className="w-7 h-7 grid place-items-center rounded-md opacity-0 group-hover/row:opacity-100 focus:opacity-100 hover:bg-black/10 dark:hover:bg-white/10 transition-opacity">
                        <ListEnd size={14} />
                    </button>
                )}
                {canSaveToPlaylist && onSaveToPlaylist && (
                    <button type="button" onClick={onSaveToPlaylist} title={t('playlist.saveToPlaylist')} aria-label={t('playlist.saveToPlaylist')}
                        className="w-7 h-7 grid place-items-center rounded-md opacity-0 group-hover/row:opacity-100 focus:opacity-100 hover:bg-black/10 dark:hover:bg-white/10 transition-opacity">
                        <ListPlus size={14} />
                    </button>
                )}
                <button type="button" onClick={() => pressUnifiedSongLike(track)}
                    title={t(liked ? 'player.unlike' : 'player.like')} aria-label={t(liked ? 'player.unlike' : 'player.like')}
                    aria-pressed={liked}
                    className="w-7 h-7 grid place-items-center rounded-md hover:bg-black/10 dark:hover:bg-white/10">
                    <Heart size={14} fill={liked ? 'currentColor' : 'none'} />
                </button>
            </div>
        </div>
    );
};

export const CollectionTrackList: React.FC<{
    tracks: SongResult[];
    playingKey: string | null;
    onPlay: (track: SongResult, index: number) => void;
    onPlayNext?: (track: SongResult) => void;
    onSaveToPlaylist?: (tracks: SongResult[]) => void;
    canSaveToPlaylist?: (track: SongResult) => boolean;
    /** 选择模式：行首是勾选框，点行选中；不给就是普通播放列表。 */
    selectedKeys?: ReadonlySet<string>;
    onToggleSelect?: (track: SongResult) => void;
}> = ({ tracks, playingKey, onPlay, onPlayNext, onSaveToPlaylist, canSaveToPlaylist, selectedKeys, onToggleSelect }) => {
    const { t } = useTranslation();
    return (
        <div className="w-full h-full min-h-0 overflow-y-auto overscroll-contain px-[clamp(1rem,4vw,3rem)] pt-2 pb-6" data-collection-layout="list">
            <div className="flex items-center gap-3 px-3 pb-1 mb-1 border-b text-[11px] opacity-40"
                style={{ borderColor: 'color-mix(in srgb, var(--text-primary) 12%, transparent)' }}>
                <span className={onToggleSelect ? 'w-3.5 text-center' : 'w-6 text-center'}>{onToggleSelect ? '' : t('localMusic.trackNumber')}</span>
                <span className="w-10" />
                <span className="flex-1">{t('localMusic.title')}</span>
                <span className="hidden md:block w-[22%]">{t('localMusic.album')}</span>
                <span className="w-12 text-right">{t('localMusic.duration')}</span>
                <span className="w-[7.25rem]" />
            </div>
            {tracks.map((track, index) => (
                <TrackRow key={`${getPlaybackSongKey(track)}-${index}`}
                    track={track}
                    index={index}
                    isActive={playingKey !== null && getPlaybackSongKey(track) === playingKey}
                    onPlay={() => onPlay(track, index)}
                    onPlayNext={onPlayNext ? () => onPlayNext(track) : undefined}
                    onSaveToPlaylist={onSaveToPlaylist ? () => onSaveToPlaylist([track]) : undefined}
                    canSaveToPlaylist={canSaveToPlaylist ? canSaveToPlaylist(track) : false}
                    isSelected={selectedKeys ? selectedKeys.has(getPlaybackSongKey(track)) : undefined}
                    onToggleSelect={onToggleSelect ? () => onToggleSelect(track) : undefined}
                />
            ))}
        </div>
    );
};
