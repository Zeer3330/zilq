import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { List, useListRef } from 'react-window';
import type { UnifiedSong } from '../../../types';
import type { MediaId } from '../../../types/onlineMusic';
import type { SearchCollectionResult, SearchGrouping } from '../../../stores/useSearchNavigationStore';
import SearchResultRow from './SearchResultRow';
import SearchCollectionRow from './SearchCollectionRow';
import SearchPlatformGroupRow from './SearchPlatformGroupRow';
import { searchPlatformTagOf } from './searchPlatformTag';
import { orderPlatformNav, platformOrderRank, type PlatformNavItem } from './searchPlatformNav';

// src/components/app/search/SearchResultsList.tsx

/** 结果到了之后这么久，行的入场动画放完：再滚出来的行不再滑入（search.css 的 data-search-entered）。 */
const ROW_REVEAL_MS = 1000;
/** 看得见的最后一行离列表末尾不到这么多行，就算滚到底了，提前要下一页。 */
const REACH_END_ROWS = 4;
/** 歌曲行与平台分组行的高度（分组模式下两种行混在同一个虚拟列表里，靠 rowHeight 按行取）。 */
const SONG_ROW_HEIGHT = 76;
const GROUP_ROW_HEIGHT = 38;

type SongHandlers = {
    onPlayTrack: (track: UnifiedSong) => void;
    onAddTrackToQueue: (track: UnifiedSong) => void;
    onCollectTrack?: (track: UnifiedSong) => void;
    onDownloadTrack?: (track: UnifiedSong) => void;
    canSaveTrackToPlaylist?: (track: UnifiedSong) => boolean;
    onSaveTrackToPlaylist?: (track: UnifiedSong) => void;
    onOpenArtist: (track: UnifiedSong, artistName: string, artistId?: MediaId, entityId?: string) => void;
    onOpenAlbum: (track: UnifiedSong, albumName: string, albumId?: MediaId, entityId?: string) => void;
};

type SearchResultsListProps = SongHandlers & {
    /** 单曲结果；搜专辑、歌单时给 collections。 */
    tracks?: UnifiedSong[];
    collections?: SearchCollectionResult[];
    /** 单曲怎么排：按来源平台分组（默认）或平铺。歌曲没标平台时总是平铺。 */
    grouping?: SearchGrouping;
    /** 换了这组结果（来源、种类或词变了）就再放一次入场动画。 */
    revealKey: string;
    scrollTop: number;
    onScrollTopChange: (scrollTop: number) => void;
    onOpenCollection: (collection: SearchCollectionResult) => void;
    /** 滚到（接近）底了：要下一页。没有下一页或正在加载时不给。 */
    onReachEnd?: () => void;
};

/** 虚拟列表里的一行：平台分组标题，或一首歌（`index` 是它在自己那一组里的序号，从 1 起）。 */
type ResultRow =
    | { kind: 'header'; key: string; label: string; count: number }
    | { kind: 'song'; track: UnifiedSong; index: number };

type SongRowProps = SongHandlers & { rows: ResultRow[] };
type CollectionRowProps = { collections: SearchCollectionResult[]; onOpenCollection: (collection: SearchCollectionResult) => void };

/** 这首歌来自哪一家（音源写在 `sourceRef.providerData` 上的两个字段）；没标就是 null。 */
const platformOf = searchPlatformTagOf;

const flatRows = (tracks: UnifiedSong[]): ResultRow[] => tracks.map((track, index) => ({ kind: 'song', track, index }));

/**
 * 分组：按平台导航的固定顺序（酷狗 → 网易云 → QQ 音乐 → 酷我）排，每组一行标题 + 组内歌曲（序号重新从 1 起）。
 * 音源返回结果的先后各家不同（洛雪把酷我排在前面），不能拿它当界面顺序，否则首屏落在哪一家全凭音源心情，
 * 还会和按固定顺序排的导航对不上。名单外的平台按出现顺序接在后面。
 * 只要有一首说不出平台，就整份平铺——分组只对全都能说出平台的结果有意义。
 */
const groupedRows = (tracks: UnifiedSong[]): ResultRow[] => {
    const groups = new Map<string, { label: string; items: UnifiedSong[] }>();
    for (const track of tracks) {
        const platform = platformOf(track);
        if (!platform) return flatRows(tracks);
        const group = groups.get(platform.key);
        if (group) group.items.push(track);
        else groups.set(platform.key, { label: platform.label, items: [track] });
    }
    const rows: ResultRow[] = [];
    const orderedGroups = [...groups].sort(([a], [b]) => platformOrderRank(a) - platformOrderRank(b));
    for (const [key, group] of orderedGroups) {
        rows.push({ kind: 'header', key, label: group.label, count: group.items.length });
        group.items.forEach((track, index) => rows.push({ kind: 'song', track, index }));
    }
    return rows;
};

/**
 * 分组导航：从行列表里抽出各平台分组的头部行，按固定顺序排。
 * 只有分组模式（有 header 行）才有导航项；列表里没出现的平台不给按钮。
 */
const navTargetsOf = (rows: ResultRow[]): PlatformNavItem[] => orderPlatformNav(
    rows.flatMap((row, rowIndex) => row.kind === 'header'
        ? [{ key: row.key, label: row.label, rowIndex, count: row.count }]
        : []),
);

/**
 * 某个滚动位置落在哪个分组：逐行累加高度（header 38 / song 76），找最后一个 offset <= scrollTop 的 header。
 */
const activeGroupKeyAt = (rows: ResultRow[], scrollTop: number): string | null => {
    let offset = 0;
    let active: string | null = null;
    for (const row of rows) {
        if (offset > scrollTop) break;
        if (row.kind === 'header') active = row.key;
        offset += row.kind === 'header' ? GROUP_ROW_HEIGHT : SONG_ROW_HEIGHT;
    }
    return active;
};

const SongRow = ({ index, style, rows, ...handlers }: { index: number; style: React.CSSProperties } & SongRowProps) => {
    const row = rows[index];
    if (!row) return null;
    if (row.kind === 'header') {
        return <SearchPlatformGroupRow label={row.label} count={row.count} style={style} />;
    }
    return <SearchResultRow track={row.track} index={row.index} style={style} {...handlers} />;
};

const CollectionRow = ({ index, style, collections, onOpenCollection }: { index: number; style: React.CSSProperties } & CollectionRowProps) => (
    <SearchCollectionRow collection={collections[index]} index={index} style={style} onOpenCollection={onOpenCollection} />
);

const SearchResultsList: React.FC<SearchResultsListProps> = ({
    tracks,
    collections,
    grouping = 'platform',
    revealKey,
    scrollTop,
    onScrollTopChange,
    onPlayTrack,
    onAddTrackToQueue,
    onCollectTrack,
    onDownloadTrack,
    canSaveTrackToPlaylist,
    onSaveTrackToPlaylist,
    onOpenArtist,
    onOpenAlbum,
    onOpenCollection,
    onReachEnd,
}) => {
    const listRef = useListRef(null);
    const latestScrollTopRef = useRef(scrollTop);
    const commitTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    // 入场放完的是哪一组结果：换组的那一次渲染里就不相等，行从第一帧起带着动画。
    const [enteredKey, setEnteredKey] = useState<string | null>(null);
    const isCollectionList = Boolean(collections);
    const rows = useMemo<ResultRow[]>(() => {
        if (isCollectionList) return [];
        const list = tracks ?? [];
        return grouping === 'platform' ? groupedRows(list) : flatRows(list);
    }, [grouping, isCollectionList, tracks]);
    const rowCount = isCollectionList ? collections?.length ?? 0 : rows.length;
    const songRowProps = useMemo<SongRowProps>(() => ({
        rows,
        onPlayTrack,
        onAddTrackToQueue,
        onCollectTrack,
        onDownloadTrack,
        canSaveTrackToPlaylist,
        onSaveTrackToPlaylist,
        onOpenArtist,
        onOpenAlbum,
    }), [canSaveTrackToPlaylist, onAddTrackToQueue, onCollectTrack, onDownloadTrack, onOpenAlbum, onOpenArtist, onPlayTrack, onSaveTrackToPlaylist, rows]);
    const collectionRowProps = useMemo<CollectionRowProps>(() => ({
        collections: collections ?? [],
        onOpenCollection,
    }), [collections, onOpenCollection]);
    const rowHeight = useCallback((index: number) => (rows[index]?.kind === 'header' ? GROUP_ROW_HEIGHT : SONG_ROW_HEIGHT), [rows]);
    const navItems = useMemo(() => navTargetsOf(rows), [rows]);
    // 导航高亮跟着列表真实滚动位置走，而不是 store 里异步提交的那个 scrollTop：
    // 从播放页返回时 store 还留着旧位置，列表却可能从顶部重新挂起来，读 store 就会「高亮酷狗、内容却是酷我」。
    const [activePlatform, setActivePlatform] = useState<string | null>(() => activeGroupKeyAt(rows, scrollTop));
    const syncActivePlatform = useCallback((top: number, currentRows: ResultRow[]) => {
        const next = activeGroupKeyAt(currentRows, top);
        setActivePlatform(prev => (prev === next ? prev : next));
    }, []);
    const handlePlatformNav = useCallback((rowIndex: number) => {
        listRef.current?.scrollToRow({ index: rowIndex, align: 'start' });
    }, []);

    // 恢复滚动位置用 ref 读最新值，但效果只在列表内容换组时跑：用户滚动时 store 的 scrollTop 是防抖提交的，
    // 拿它当 effect 依赖会把列表拽回 120ms 前的位置。挂载 / 换结果时 element 或内容高度可能还没就绪，重试几帧。
    const pendingScrollTopRef = useRef(scrollTop);
    pendingScrollTopRef.current = scrollTop;
    const applyScrollTop = useCallback(() => {
        const element = listRef.current?.element;
        if (!element) return false;
        const maxScroll = Math.max(0, element.scrollHeight - element.clientHeight);
        if (maxScroll < pendingScrollTopRef.current - 1) return false;
        const target = Math.min(Math.max(pendingScrollTopRef.current, 0), maxScroll);
        if (Math.abs(element.scrollTop - target) > 1) element.scrollTop = target;
        const actual = element.scrollTop;
        latestScrollTopRef.current = actual;
        syncActivePlatform(actual, rows);
        return true;
    }, [listRef, rows, syncActivePlatform]);

    useLayoutEffect(() => {
        let frame = 0;
        let attempts = 0;
        const tryApply = () => {
            if (applyScrollTop() || attempts++ >= 3) return;
            frame = requestAnimationFrame(tryApply);
        };
        tryApply();
        return () => cancelAnimationFrame(frame);
    }, [applyScrollTop, revealKey]);

    useEffect(() => {
        const timer = setTimeout(() => setEnteredKey(revealKey), ROW_REVEAL_MS);
        return () => clearTimeout(timer);
    }, [revealKey]);

    useEffect(() => () => {
        if (commitTimerRef.current) {
            clearTimeout(commitTimerRef.current);
        }
        onScrollTopChange(latestScrollTopRef.current);
    }, [onScrollTopChange]);

    // react-window 在可见范围或这个回调换了时回调它：onReachEnd 重新给出（上一页到了）、行数变了，
    // 都会再看一眼是不是还在底部；其余重渲染保持同一个函数，不重复要。
    const handleRowsRendered = useCallback((visibleRows: { startIndex: number; stopIndex: number }) => {
        if (onReachEnd && rowCount > 0 && visibleRows.stopIndex >= rowCount - REACH_END_ROWS) onReachEnd();
    }, [onReachEnd, rowCount]);

    const handleScroll = (event: React.UIEvent<HTMLDivElement>) => {
        const next = event.currentTarget.scrollTop;
        latestScrollTopRef.current = next;
        syncActivePlatform(next, rows);
        if (commitTimerRef.current) {
            clearTimeout(commitTimerRef.current);
        }
        commitTimerRef.current = setTimeout(() => {
            onScrollTopChange(latestScrollTopRef.current);
        }, 120);
    };

    return (
        <div className="search-list search-list-shell h-full w-full" data-search-entered={enteredKey === revealKey ? '' : undefined}>
            {navItems.length > 1 && (
                <div className="search-platform-nav" role="navigation" aria-label="Platforms">
                    {navItems.map(item => (
                        <button
                            key={item.key}
                            type="button"
                            className="search-platform-nav-item"
                            data-active={activePlatform === item.key ? '' : undefined}
                            onClick={() => handlePlatformNav(item.rowIndex)}
                            title={item.label}
                        >
                            <span>{item.label}</span>
                            <span className="search-platform-nav-count">{item.count}</span>
                        </button>
                    ))}
                </div>
            )}
            <div className="search-list-body">
                {isCollectionList ? (
                    <List
                        listRef={listRef}
                        rowCount={rowCount}
                        rowHeight={84}
                        rowComponent={CollectionRow as any}
                        rowProps={collectionRowProps}
                        overscanCount={6}
                        className="custom-scrollbar"
                        style={{ height: '100%', width: '100%' }}
                        onScroll={handleScroll}
                        onRowsRendered={handleRowsRendered}
                    />
                ) : (
                    <List
                        listRef={listRef}
                        rowCount={rowCount}
                        rowHeight={rowHeight}
                        rowComponent={SongRow as any}
                        rowProps={songRowProps}
                        overscanCount={6}
                        className="custom-scrollbar"
                        style={{ height: '100%', width: '100%' }}
                        onScroll={handleScroll}
                        onRowsRendered={handleRowsRendered}
                    />
                )}
            </div>
        </div>
    );
};

export default SearchResultsList;
