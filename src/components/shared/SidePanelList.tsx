import React, { useEffect, useRef, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { X, Play, ListEnd, ListPlus, Heart, Download } from 'lucide-react';
import { List as VirtualList } from 'react-window';
import { useTranslation } from 'react-i18next';
import { getSizedCoverUrl } from '../../utils/coverUrl';
import { getSongArtistLabel, getSongCoverUrl } from '../../services/onlineMusic/songMetadata';
import type { SongResult } from '../../types';
import { useSidePanelBottomPx } from '../../hooks/usePlayerBottomBarBottomPx';
import { useUnifiedSongLike } from '../../hooks/useUnifiedSongLike';
import { pressUnifiedSongLike } from '../../services/songLike/unifiedSongLike';
import { SelectionCheckbox } from './SelectionCheckbox';

export interface SidePanelListProps<T> {
    isOpen: boolean;
    onClose: () => void;
    title: string;
    items: T[];
    renderItem: (item: T, index: number, style: React.CSSProperties) => React.ReactNode;
    itemHeight: number;
    isDaylight: boolean;
    focusedIndex?: number;
    /** A change of this number scrolls to the focused row again, though it is the row it was. */
    revealTimes?: number;
    hideTitle?: boolean;
    headerLeadingActions?: React.ReactNode;
    headerActions?: React.ReactNode;
    /** 标题下面的一条工具行（筛选、排序、批量），由调用方给。 */
    toolbar?: React.ReactNode;
}

const RowComponent = ({ index, style, items, renderItem }: any): React.ReactElement => {
    return <>{renderItem(items[index], index, style)}</>;
};

export function SidePanelList<T>({
    isOpen,
    onClose,
    title,
    items,
    renderItem,
    itemHeight,
    isDaylight,
    focusedIndex,
    revealTimes,
    hideTitle = false,
    headerLeadingActions,
    headerActions,
    toolbar,
}: SidePanelListProps<T>) {
    const { t } = useTranslation();
    const [listHeight, setListHeight] = useState(400);
    const listContainerRef = useRef<HTMLDivElement>(null);
    const virtualListRef = useRef<any>(null);
    const bottomBarBottomPx = useSidePanelBottomPx();

    const rowProps = React.useMemo(() => ({ items, renderItem }), [items, renderItem]);

    // Measure list container height for react-window
    useEffect(() => {
        if (isOpen && listContainerRef.current) {
            const el = listContainerRef.current;
            setListHeight(el.clientHeight);
            const observer = new ResizeObserver(() => {
                setListHeight(el.clientHeight);
            });
            observer.observe(el);
            return () => observer.disconnect();
        }
    }, [isOpen]);

    const lastScrollTargetRef = useRef<number | null>(null);

    // Scroll to focused index when opened or focused index changes
    useEffect(() => {
        if (isOpen && focusedIndex !== undefined && virtualListRef.current) {
            // Use a small timeout to ensure the list has rendered first
                const isInitialOpen = lastScrollTargetRef.current === null;
                const delay = isInitialOpen ? 50 : 350; // Debounce subsequent scroll updates
                
                const timer = setTimeout(() => {
                    const list = virtualListRef.current;
                    if (!list) return;
    
                    // If opening panel for the first time
                    if (isInitialOpen) {
                        // Start from nearby (e.g. 8 items above) to create a short smooth scroll effect
                        const jumpIndex = Math.max(0, focusedIndex - 8);
                        list.scrollToRow({ index: jumpIndex, align: 'start', behavior: 'auto' });
                        
                        setTimeout(() => {
                            list.scrollToRow({ index: focusedIndex, align: 'center', behavior: 'smooth' });
                        }, 50);
                    } else {
                        // If already open, just smoothly scroll to the target directly
                        list.scrollToRow({ index: focusedIndex, align: 'center', behavior: 'smooth' });
                    }
                    
                    lastScrollTargetRef.current = focusedIndex;
                }, delay);
                return () => clearTimeout(timer);
            } else if (!isOpen) {
                lastScrollTargetRef.current = null;
            }
    }, [isOpen, focusedIndex, revealTimes]);

    return (
        <AnimatePresence>
            {isOpen && (
                <motion.div
                    initial={{ opacity: 0, x: 60, scale: 0.95 }}
                    animate={{ opacity: 1, x: 0, scale: 1 }}
                    exit={{ opacity: 0, x: 60, scale: 0.95 }}
                    transition={{ duration: 0.35, ease: [0.16, 1, 0.3, 1] }}
                    data-testid="side-panel-list"
                    className="absolute right-6 top-24 w-[30rem] max-w-[calc(100vw-3rem)] rounded-3xl z-[80] flex flex-col p-6 shadow-2xl border backdrop-blur-2xl pointer-events-auto theme-glass-panel"
                    style={{
                        bottom: bottomBarBottomPx,
                        boxShadow: '0 8px 32px 0 rgba(0, 0, 0, 0.2)',
                        color: 'var(--text-primary)'
                    }}
                >
                    {/* Header */}
                    <div className="flex items-center justify-between gap-2 mb-4 shrink-0">
                        <div className="min-w-0 flex-1">
                            {headerLeadingActions}
                            {!hideTitle && (
                                <h3 className="font-bold text-lg tracking-tight truncate pr-2">
                                    {title}
                                </h3>
                            )}
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                            {headerActions}
                            <button
                                onClick={onClose}
                                className="p-1.5 rounded-full hover:bg-black/10 dark:hover:bg-white/10 transition-colors"
                            >
                                <X size={18} />
                            </button>
                        </div>
                    </div>

                    {toolbar && (
                        <div className="shrink-0 mb-3" data-side-panel-toolbar>{toolbar}</div>
                    )}

                    {/* List Area */}
                    <div ref={listContainerRef} className="flex-1 overflow-hidden relative rounded-xl">
                        {items.length === 0 ? (
                            <div className="absolute inset-0 flex items-center justify-center opacity-50 text-sm">
                                {t('home.loadingLibrary') || 'No items'}
                            </div>
                        ) : (
                            <VirtualList
                                listRef={virtualListRef}
                                style={{ height: listHeight, width: '100%' }}
                                rowCount={items.length}
                                rowHeight={itemHeight}
                                rowProps={rowProps}
                                rowComponent={RowComponent}
                                className="overflow-x-hidden custom-scrollbar"
                            />
                        )}
                    </div>
                </motion.div>
            )}
        </AnimatePresence>
    );
}

// Reusable list item for tracks
export const TrackListItem = React.memo<{
    track: SongResult;
    index: number;
    style: React.CSSProperties;
    onPlay: () => void;
    /** 下一首播放（插到正在播放的那首后面）。 */
    onPlayNext?: () => void;
    /** 添加到歌单（应用的歌单选择器）；不给就没有这颗按钮。 */
    onSaveToPlaylist?: () => void;
    /** 下载这一首（和探索页歌曲条上的那颗同一个入口）；不给就没有这颗按钮。 */
    onDownload?: () => void;
    /** 批量选择：给了就是选择模式，行首换成勾选框，点整行是选中而不是播放。 */
    isSelected?: boolean;
    onToggleSelect?: () => void;
    isUnavailable?: boolean;
    isActive?: boolean;
    albumTrackLabel?: string | null;
    /** 这一首来自哪里（混合来源的歌单里才给），跟在歌手后面。 */
    sourceLabel?: string;
    /** 播不了的原因（音源已停用之类），跟在最后。 */
    unavailableLabel?: string;
}>(({ track, index, style, onPlay, onPlayNext, onSaveToPlaylist, onDownload, isSelected, onToggleSelect, isUnavailable, isActive, albumTrackLabel, sourceLabel, unavailableLabel }) => {
    const { t } = useTranslation();
    const coverUrl = getSongCoverUrl(track) || '';
    const artistName = getSongArtistLabel(track).split(',')[0]?.trim() || 'Unknown Artist';
    const liked = useUnifiedSongLike(track);
    
    return (
        <div 
            style={style} 
            className="px-2 py-1"
        >
            <div 
                onClick={onToggleSelect ?? (isUnavailable ? undefined : onPlay)}
                className={`flex items-center gap-3 p-2 rounded-lg transition-colors w-full h-full ${
                    isUnavailable 
                        ? 'opacity-40 cursor-not-allowed' 
                        : isActive
                            ? 'bg-black/10 dark:bg-white/10 cursor-pointer group'
                            : 'hover:bg-black/5 dark:hover:bg-white/5 cursor-pointer group'
                }`}
            >
                {onToggleSelect && (
                    <SelectionCheckbox checked={Boolean(isSelected)} onChange={onToggleSelect} label={track.name} />
                )}
                <div className="relative w-10 h-10 shrink-0 rounded overflow-hidden bg-zinc-200 dark:bg-zinc-800">
                    {coverUrl && (
                        <img 
                            src={getSizedCoverUrl(coverUrl, 50)} 
                            alt={track.name}
                            className="w-full h-full object-cover"
                            loading="lazy"
                        />
                    )}
                    {!isUnavailable && (
                        <div className="absolute inset-0 bg-black/40 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity">
                            <Play size={16} className="text-white fill-white ml-0.5" />
                        </div>
                    )}
                </div>
                <div className="flex flex-col min-w-0 flex-1 justify-center">
                    <div className="flex min-w-0 items-baseline gap-1.5 leading-tight">
                        <span className="text-sm font-semibold truncate">{track.name}</span>
                        {albumTrackLabel && (
                            <span className="shrink-0 text-[10px] font-medium tabular-nums opacity-45">
                                {albumTrackLabel}
                            </span>
                        )}
                    </div>
                    <div className="text-[10px] opacity-60 truncate leading-tight mt-0.5">
                        {[artistName, sourceLabel, isUnavailable ? unavailableLabel : ''].filter(Boolean).join(' · ')}
                    </div>
                </div>
                {!isUnavailable && (
                    <button
                        onClick={(e) => { e.stopPropagation(); onPlay(); }}
                        className="p-2 ml-1 rounded-full hover:bg-black/10 dark:hover:bg-white/10 opacity-0 group-hover:opacity-100 transition-all shrink-0"
                        title={t('player.play')}
                        aria-label={t('player.play')}
                        data-track-action="play"
                        style={{ color: 'var(--text-secondary)' }}
                    >
                        <Play size={15} fill="currentColor" />
                    </button>
                )}
                {!isUnavailable && onPlayNext && (
                    <button
                        onClick={(e) => { e.stopPropagation(); onPlayNext(); }}
                        className="p-2 ml-1 rounded-full hover:bg-black/10 dark:hover:bg-white/10 opacity-0 group-hover:opacity-100 transition-all shrink-0"
                        title={t('queue.playNext')}
                        aria-label={t('queue.playNext')}
                        data-track-action="play-next"
                        style={{ color: 'var(--text-secondary)' }}
                    >
                        <ListEnd size={15} />
                    </button>
                )}
                {!isUnavailable && onSaveToPlaylist && (
                    <button
                        onClick={(e) => { e.stopPropagation(); onSaveToPlaylist(); }}
                        className="p-2 ml-1 rounded-full hover:bg-black/10 dark:hover:bg-white/10 opacity-0 group-hover:opacity-100 transition-all shrink-0"
                        title={t('playlist.saveToPlaylist')}
                        aria-label={t('playlist.saveToPlaylist')}
                        data-track-action="save-to-playlist"
                        style={{ color: 'var(--text-secondary)' }}
                    >
                        <ListPlus size={15} />
                    </button>
                )}
                {!isUnavailable && onDownload && (
                    <button
                        onClick={(e) => { e.stopPropagation(); onDownload(); }}
                        className="p-2 ml-1 rounded-full hover:bg-black/10 dark:hover:bg-white/10 opacity-0 group-hover:opacity-100 transition-all shrink-0"
                        title={t('options.playerControlSlotAction_download')}
                        aria-label={t('options.playerControlSlotAction_download')}
                        data-track-action="download"
                        style={{ color: 'var(--text-secondary)' }}
                    >
                        <Download size={15} />
                    </button>
                )}
                {!isUnavailable && (
                    <button
                        onClick={(e) => { e.stopPropagation(); pressUnifiedSongLike(track); }}
                        className="p-2 ml-1 rounded-full hover:bg-black/10 dark:hover:bg-white/10 transition-all shrink-0"
                        title={t(liked ? 'player.unlike' : 'player.like')}
                        aria-label={t(liked ? 'player.unlike' : 'player.like')}
                        aria-pressed={liked}
                        data-track-action="like"
                        style={{ color: 'var(--text-secondary)' }}
                    >
                        <Heart size={15} fill={liked ? 'currentColor' : 'none'} />
                    </button>
                )}
            </div>
        </div>
    );
});

// Reusable list item for collections
export const CollectionListItem = React.memo<{
    item: any;
    index: number;
    style: React.CSSProperties;
    onClick: () => void;
    isActive?: boolean;
}>(({ item, index, style, onClick, isActive }) => {
    return (
        <div 
            style={style} 
            className="px-2 py-1"
        >
            <div 
                onClick={onClick}
                className={`flex items-center gap-3 p-2 rounded-lg transition-colors w-full h-full ${
                    isActive
                        ? 'bg-black/10 dark:bg-white/10 cursor-pointer group'
                        : 'hover:bg-black/5 dark:hover:bg-white/5 cursor-pointer group'
                }`}
            >
                <div className="w-10 h-10 shrink-0 rounded overflow-hidden bg-zinc-200 dark:bg-zinc-800 relative">
                    {item.coverUrl && (
                        <img 
                            src={getSizedCoverUrl(item.coverUrl, 512)}
                            alt={item.name}
                            className="w-full h-full object-cover"
                            loading="lazy"
                        />
                    )}
                </div>
                <div className="flex flex-col min-w-0 flex-1 justify-center">
                    <div className="text-sm font-semibold truncate leading-tight">{item.name}</div>
                    {item.description && (
                        <div className="text-[10px] opacity-60 truncate leading-tight mt-0.5">{item.description}</div>
                    )}
                </div>
            </div>
        </div>
    );
});
