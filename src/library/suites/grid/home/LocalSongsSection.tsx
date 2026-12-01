import React, { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { CheckSquare, Copy, LayoutGrid, Play, Search, Trash2, X } from 'lucide-react';
import type { LocalLibraryGroup, LocalSong, SongResult, UnifiedSong } from '../../../../types';
import type { LibraryLocalCatalogSnapshot } from '../../../core/home/home.contract';
import type { LibraryPlaybackPort } from '../../../core/shared/ports.contract';
import { buildLocalQueue } from '../../../../services/playbackAdapters';
import { sortLocalFolderSongs } from '../../../../utils/localSongSorting';
import { getPlaybackSongKey } from '../../../../utils/appPlaybackGuards';
import { useLocalTrackSortStore } from '../../../core/directory/useLocalTrackSortStore';
import { LocalTrackSortDirectionButton, LocalTrackSortMenu } from '../../../../components/shared/LocalTrackSortMenu';
import { CollectionTrackList } from '../collection/CollectionTrackList';
import { SelectionCheckbox } from '../../../../components/shared/SelectionCheckbox';
import LocalDedupDialog from '../../../../components/local-library-manager/LocalDedupDialog';
import { removeDuplicateLocalSongs } from '../../../../components/local-library-manager/localDedupMutations';
import ConfirmDialog from '../../../../components/shared/ConfirmDialog';
import { buildDedupGroups, countDedupRemovals } from '../../../../services/localDedup';

// src/library/suites/grid/home/LocalSongsSection.tsx
// 本地页签「单曲」那一页：就在首页里平铺曲目（不占满全屏），带播放全部、检索、排序、批量。
// 磁贴（卡片铺开）才是另一个层：交给集合页（homeActions.openLocalGroup），由它全屏展示。
// 曲目、排序规则、播放回调都用现成的：排序是 core 的本地排序 store，播放走播放端口。

const matchesQuery = (song: LocalSong, query: string): boolean => {
    const needle = query.trim().toLocaleLowerCase();
    if (!needle) return true;
    const fields = [
        song.title,
        song.fileName,
        song.onlineMetadata?.artists.map(artist => artist.name).join(', '),
        song.importedMetadata.artistNames.join(', '),
        song.onlineMetadata?.album?.name,
        song.importedMetadata.albumName,
    ];
    return fields.some(field => Boolean(field) && String(field).toLocaleLowerCase().includes(needle));
};

export const LocalSongsSection: React.FC<{
    songs: LocalSong[];
    catalog: LibraryLocalCatalogSnapshot;
    playback?: LibraryPlaybackPort;
    /** 「全部歌曲」那一组：磁贴按钮用它打开集合页。 */
    allSongsGroup?: LocalLibraryGroup;
    onOpenTiles?: (group: LocalLibraryGroup) => void;
    isDaylight?: boolean;
}> = ({ songs, catalog, playback, allSongsGroup, onOpenTiles, isDaylight = false }) => {
    const { t } = useTranslation();
    const sortField = useLocalTrackSortStore(state => state.field);
    const sortDirection = useLocalTrackSortStore(state => state.direction);
    const setSortField = useLocalTrackSortStore(state => state.setField);
    const setSortDirection = useLocalTrackSortStore(state => state.setDirection);
    const [query, setQuery] = useState('');
    const [selectMode, setSelectMode] = useState(false);
    const [selected, setSelected] = useState<ReadonlySet<string>>(() => new Set());
    const [dedupOpen, setDedupOpen] = useState(false);
    const [dedupNotice, setDedupNotice] = useState<string | null>(null);
    const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);
    const [deleting, setDeleting] = useState(false);

    // 本地曲库在去重删除后会重读；提示条几秒后自行消失。
    const duplicateCount = useMemo(() => countDedupRemovals(buildDedupGroups(songs)), [songs]);
    useEffect(() => {
        if (!dedupNotice) return;
        const timer = window.setTimeout(() => setDedupNotice(null), 4000);
        return () => window.clearTimeout(timer);
    }, [dedupNotice]);

    const visibleSongs = useMemo(() => {
        const matched = songs.filter(song => matchesQuery(song, query));
        return sortLocalFolderSongs(matched, sortField, sortDirection);
    }, [songs, query, sortDirection, sortField]);

    // 本地歌 → 统一歌曲对象（队列 / 播放 / 收藏同一入口）。
    const tracks = useMemo(() => buildLocalQueue(visibleSongs, undefined, catalog, 256), [visibleSongs, catalog]);
    const selectedTracks = useMemo(() => {
        if (selected.size === 0) return [] as UnifiedSong[];
        return tracks.filter(track => selected.has(getPlaybackSongKey(track)));
    }, [tracks, selected]);
    // buildLocalQueue 与 visibleSongs 一一对应（同序同长），按选中的 key 反查原始 LocalSong 交给删除逻辑。
    const selectedSongs = useMemo(() => {
        const result: LocalSong[] = [];
        visibleSongs.forEach((song, index) => {
            if (selected.has(getPlaybackSongKey(tracks[index]))) result.push(song);
        });
        return result;
    }, [visibleSongs, tracks, selected]);

    const confirmDelete = async () => {
        if (deleting || selectedSongs.length === 0) return;
        setDeleting(true);
        try {
            const result = await removeDuplicateLocalSongs(selectedSongs);
            setDedupNotice(result.fileFailures > 0
                ? t('localMusic.batchDeletePartial', { count: result.removed, failed: result.fileFailures })
                : t('localMusic.batchDeleteDone', { count: result.removed }));
            setDeleteConfirmOpen(false);
            exitSelect();
        } finally {
            setDeleting(false);
        }
    };

    const toggleSelect = (track: SongResult) => {
        const key = getPlaybackSongKey(track);
        setSelected(previous => {
            const next = new Set(previous);
            if (next.has(key)) next.delete(key);
            else next.add(key);
            return next;
        });
    };
    const exitSelect = () => {
        setSelectMode(false);
        setSelected(new Set());
    };
    const allSelected = tracks.length > 0 && selected.size === tracks.length;

    const canOpenTiles = Boolean(allSongsGroup && onOpenTiles);

    return (
        <div className="relative w-full h-full min-h-0 flex flex-col" data-local-songs-section>
            <div className="shrink-0 flex flex-wrap items-center gap-2 px-[clamp(1rem,4vw,3rem)] pt-2 pb-1">
                <button
                    type="button"
                    onClick={() => { if (tracks.length > 0) playback?.playAll(tracks); }}
                    disabled={tracks.length === 0}
                    className="h-8 px-4 rounded-full text-xs font-semibold flex items-center gap-1.5 disabled:opacity-40 cursor-pointer"
                    style={{ backgroundColor: 'var(--text-primary)', color: 'var(--bg-color)' }}
                >
                    <Play size={13} fill="currentColor" />{t('playlist.playAll')}
                </button>
                <div className="h-8 min-w-0 flex items-center gap-1.5 px-3 rounded-full border"
                    style={{ borderColor: 'color-mix(in srgb, var(--text-primary) 14%, transparent)' }}>
                    <Search size={13} className="opacity-45" />
                    <input
                        value={query}
                        onChange={event => setQuery(event.target.value)}
                        placeholder={t('home.searchLocal')}
                        aria-label={t('home.searchLocal')}
                        className="w-40 bg-transparent text-xs outline-none"
                        style={{ color: 'var(--text-primary)' }}
                    />
                    {query && (
                        <button type="button" onClick={() => setQuery('')} aria-label={t('localMusic.clear')}
                            className="opacity-50 hover:opacity-100 cursor-pointer"><X size={12} /></button>
                    )}
                </div>
                <div className="h-8 flex items-center gap-1 px-1 rounded-full border"
                    style={{ borderColor: 'color-mix(in srgb, var(--text-primary) 14%, transparent)' }}>
                    <LocalTrackSortMenu field={sortField} onFieldChange={field => setSortField(field)} />
                    <LocalTrackSortDirectionButton direction={sortDirection}
                        onDirectionChange={direction => setSortDirection(direction)} />
                </div>
                <button
                    type="button"
                    onClick={() => (selectMode ? exitSelect() : setSelectMode(true))}
                    aria-pressed={selectMode}
                    className={`h-8 px-3 rounded-full text-xs flex items-center gap-1.5 border cursor-pointer ${selectMode ? 'font-semibold' : 'opacity-70 hover:opacity-100'}`}
                    style={{
                        borderColor: 'color-mix(in srgb, var(--text-primary) 14%, transparent)',
                        ...(selectMode ? { backgroundColor: 'color-mix(in srgb, var(--text-primary) 10%, transparent)' } : {}),
                    }}
                >
                    <CheckSquare size={13} />{t('localMusic.batch')}
                </button>
                <button
                    type="button"
                    onClick={() => setDedupOpen(true)}
                    className="h-8 px-3 rounded-full text-xs flex items-center gap-1.5 border opacity-70 hover:opacity-100 cursor-pointer"
                    style={{ borderColor: 'color-mix(in srgb, var(--text-primary) 14%, transparent)' }}
                    title={t('localMusic.dedupTitle')}
                >
                    <Copy size={13} />{t('localMusic.dedup')}
                    {duplicateCount > 0 && (
                        <span className="ml-0.5 rounded-full px-1.5 text-[10px]"
                            style={{ backgroundColor: 'color-mix(in srgb, var(--text-primary) 14%, transparent)' }}>
                            {duplicateCount}
                        </span>
                    )}
                </button>
                {canOpenTiles && (
                    <button
                        type="button"
                        onClick={() => allSongsGroup && onOpenTiles?.(allSongsGroup)}
                        className="h-8 px-3 rounded-full text-xs flex items-center gap-1.5 border opacity-70 hover:opacity-100 cursor-pointer ml-auto"
                        style={{ borderColor: 'color-mix(in srgb, var(--text-primary) 14%, transparent)' }}
                        title={t('localMusic.layoutGrid')}
                    >
                        <LayoutGrid size={13} />{t('localMusic.layoutGrid')}
                    </button>
                )}
            </div>

            {selectMode && (
                <div className="shrink-0 flex items-center gap-2 px-[clamp(1rem,4vw,3rem)] pb-1 text-xs"
                    data-local-songs-batch>
                    <span className="flex items-center gap-1.5 opacity-70">
                        <SelectionCheckbox checked={allSelected} label={t('localPlaylistOrder.selectAll')}
                            onChange={() => setSelected(allSelected ? new Set() : new Set(tracks.map(track => getPlaybackSongKey(track))))} />
                        {t('localPlaylistOrder.selectAll')}
                    </span>
                    <span className="opacity-50">{t('localPlaylistOrder.selectedCount', { count: selected.size })}</span>
                    <button type="button" onClick={() => { if (selectedTracks.length > 0) playback?.playAll(selectedTracks); }}
                        disabled={selected.size === 0}
                        className="h-7 px-2.5 rounded-md flex items-center gap-1 hover:bg-black/10 dark:hover:bg-white/10 disabled:opacity-40 cursor-pointer">
                        <Play size={12} />{t('player.play')}
                    </button>
                    <button type="button" onClick={() => { if (selectedTracks.length > 0) playback?.enqueueAll(selectedTracks); }}
                        disabled={selected.size === 0}
                        className="h-7 px-2.5 rounded-md flex items-center gap-1 hover:bg-black/10 dark:hover:bg-white/10 disabled:opacity-40 cursor-pointer">
                        {t('localMusic.addToQueue')}
                    </button>
                    <button type="button" onClick={() => setDeleteConfirmOpen(true)}
                        disabled={selectedSongs.length === 0}
                        className="h-7 px-2.5 rounded-md flex items-center gap-1 hover:bg-red-500/10 text-red-500 disabled:opacity-40 cursor-pointer">
                        <Trash2 size={12} />{t('localMusic.batchDelete')}
                    </button>
                    <button type="button" onClick={exitSelect} className="ml-auto h-7 px-2.5 rounded-md opacity-60 hover:opacity-100 cursor-pointer">
                        {t('localMusic.batchDone')}
                    </button>
                </div>
            )}

            <div className="flex-1 min-h-0">
                {tracks.length === 0 ? (
                    <div className="h-full grid place-items-center text-sm opacity-40">{t('home.gridSearchNoResults')}</div>
                ) : (
                    <CollectionTrackList
                        tracks={tracks}
                        playingKey={null}
                        onPlay={(track, index) => playback?.playTrack(track, tracks.slice(index).concat(tracks.slice(0, index)))}
                        onPlayNext={playback?.playNextTrack ? track => playback.playNextTrack?.(track) : undefined}
                        onSaveToPlaylist={playback?.pickPlaylistFor ? tracks => playback.pickPlaylistFor?.(tracks) : undefined}
                        canSaveToPlaylist={playback?.canPickPlaylistFor ? track => Boolean(playback.canPickPlaylistFor?.(track)) : undefined}
                        selectedKeys={selectMode ? selected : undefined}
                        onToggleSelect={selectMode ? track => toggleSelect(track) : undefined}
                    />
                )}
            </div>

            {dedupNotice && (
                <div className="pointer-events-none absolute bottom-4 left-1/2 z-20 -translate-x-1/2 rounded-full border px-4 py-2 text-xs shadow-lg"
                    style={{
                        backgroundColor: 'var(--bg-color)',
                        borderColor: 'color-mix(in srgb, var(--text-primary) 14%, transparent)',
                        color: 'var(--text-primary)',
                    }}>
                    {dedupNotice}
                </div>
            )}
            <LocalDedupDialog
                open={dedupOpen}
                songs={songs}
                isDaylight={isDaylight}
                onClose={() => setDedupOpen(false)}
                onDone={setDedupNotice}
            />
            <ConfirmDialog
                isOpen={deleteConfirmOpen}
                isDaylight={isDaylight}
                title={t('localMusic.batchDeleteTitle')}
                description={t('localMusic.batchDeleteDesc', { count: selectedSongs.length })}
                confirmText={t('localMusic.batchDelete')}
                confirmVariant="danger"
                onConfirm={() => void confirmDelete()}
                onClose={() => setDeleteConfirmOpen(false)}
            />
        </div>
    );
};

export default LocalSongsSection;
