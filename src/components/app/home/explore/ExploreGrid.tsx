import React from 'react';
import { motion } from 'framer-motion';
import { Download, Heart, ListEnd, ListPlus, Play } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { SongResult } from '../../../../types';
import type { OmniExploreItem } from '../../../../types/onlineMusic';
import { useUnifiedSongLike } from '../../../../hooks/useUnifiedSongLike';
import { pressUnifiedSongLike } from '../../../../services/songLike/unifiedSongLike';
import { canOpenPlaylistPickerFor, openAddSongsToPlaylist } from '../../../../stores/useAddToPlaylistStore';
import { useSongDownloadStore } from '../../../../stores/useSongDownloadStore';
import { canDownloadSong } from '../../../../utils/songDownloadAvailability';
import { FOCUS_RING, Picture, formatPlays, type BodyProps } from './ExploreParts';
import { faceOf } from './exploreFace';

// src/components/app/home/explore/ExploreGrid.tsx
// 音源的「排行榜基础样式」（form 'lead-grid'）。
//
// 任何音源把区块写成 form: 'lead-grid' 并给条目带上 preview（歌名/歌手/歌曲本体），就得到这套版式：
//   · 首项是大卡，横跨整行，右侧两列共八首；
//   · 其余是等大卡，网格三列，每张三首；
//   · 卡左侧封面取「第一首歌的封面」，后面垫两层错位的叠片，左下角压播放量；
//   · 每行是可播放的歌曲行：点击歌名播放（本卡预览歌曲当队列），行尾常驻一颗红心
//     （只看 Folia「我喜欢的音乐」），指上去浮出播放 → 下一首播放 → 加入歌单。
// 没有 preview 的集合退回封面 + 副标题，不会破版。

type PreviewLine = {
    title: string;
    artist?: string;
    song?: SongResult;
    coverUrl?: string;
};

const LARGE = {
    cover: 'h-[168px] w-[168px] md:h-[184px] md:w-[184px]',
    title: 'text-[15px] md:text-[16px]',
    line: 'text-[12.5px] md:text-[13px]',
    rows: 'sm:grid-cols-2',
};
const SMALL = {
    cover: 'h-[104px] w-[104px]',
    title: 'text-[13px]',
    line: 'text-[12px]',
    rows: '',
};

/** 封面 + 后面两层错位叠片 + 左下角播放量 */
const StackedCover: React.FC<{
    url: string | undefined;
    size: string;
    large: boolean;
    plays?: number;
    label: string;
    onSelect: () => void;
}> = ({ url, size, large, plays, label, onSelect }) => (
    <div className="relative shrink-0">
        {/* 叠片：两层，往右上错开，越后越淡 */}
        <span aria-hidden className={`absolute left-2 top-2 rounded-xl bg-[var(--ex-tint-strong)] opacity-40 ${size}`} />
        <span aria-hidden className={`absolute left-1 top-1 rounded-xl bg-[var(--ex-tint-strong)] opacity-70 ${size}`} />
        <button
            type="button"
            onClick={onSelect}
            aria-label={label}
            className="group relative block overflow-hidden rounded-xl bg-[var(--ex-tint-strong)] outline-none focus-visible:ring-2 focus-visible:ring-[color:var(--text-primary)]"
        >
            <span className={`block ${size}`}>
                <Picture url={url ?? ''} size={large ? 480 : 320} className="h-full w-full" />
            </span>
            <span className="absolute inset-0 flex items-center justify-center bg-black/0 opacity-0 transition-all duration-300 group-hover:bg-black/25 group-hover:opacity-100">
                <span className="grid h-10 w-10 place-items-center rounded-full bg-white text-[11px] text-black shadow-lg">▶</span>
            </span>
            {plays ? (
                <span className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/65 to-transparent px-2 pb-1.5 pt-6 text-[11px] font-medium text-white">
                    {formatPlays(plays)}
                </span>
            ) : null}
        </button>
    </div>
);

const EntryRow: React.FC<{
    line: PreviewLine;
    index: number;
    size: typeof LARGE | typeof SMALL;
    song?: SongResult;
    onPlay?: () => void;
    onEnqueue?: () => void;
}> = ({ line, index, size, song, onPlay, onEnqueue }) => {
    const { t } = useTranslation();
    const liked = useUnifiedSongLike(song);
    const openDownload = useSongDownloadStore(state => state.openDialog);
    if (!song || !onPlay) {
        return (
            <span className={`flex min-w-0 items-center gap-2 ${size.line}`}>
                <span className="w-3 shrink-0 text-[color:var(--ex-soft)]">{index + 1}</span>
                <span className="min-w-0 flex-1">
                    <span className="block truncate leading-snug">{line.title}</span>
                    {line.artist && <span className="block truncate text-[11px] leading-snug text-[color:var(--ex-soft)]">{line.artist}</span>}
                </span>
            </span>
        );
    }
    const action = `grid h-6 w-6 shrink-0 place-items-center rounded-md text-[color:var(--ex-soft)] transition-colors hover:bg-[var(--ex-tint-strong)] hover:text-[color:var(--text-primary)] ${FOCUS_RING}`;
    return (
        <div
            className={`group/line relative flex min-w-0 items-center rounded-md py-0.5 pl-1 pr-7 transition-colors hover:bg-[var(--ex-tint-strong)] ${size.line}`}
        >
            <button
                type="button"
                onClick={(event) => { event.stopPropagation(); onPlay(); }}
                title={t('player.play')}
                className="flex min-w-0 flex-1 items-center gap-2 text-left"
            >
                <span className="w-3 shrink-0 text-[color:var(--ex-soft)]">{index + 1}</span>
                {/* 悬浮时图标压在这一层上面：把文字右端渐隐掉，图标区只看见按钮，
                    不靠加底色（跟背景不突兀）。渐隐宽度对齐 right-7 那组四颗按钮。 */}
                <span className={`min-w-0 flex-1 transition-[mask-image] duration-200 group-hover/line:[mask-image:linear-gradient(to_right,black_calc(100%_-_7rem),transparent_calc(100%_-_6.25rem))] group-focus-within/line:[mask-image:linear-gradient(to_right,black_calc(100%_-_7rem),transparent_calc(100%_-_6.25rem))]`}>
                    <span className="block truncate leading-snug">{line.title}</span>
                    {line.artist && <span className="block truncate text-[11px] leading-snug text-[color:var(--ex-soft)]">{line.artist}</span>}
                </span>
            </button>
            {/* 指上去才浮出：播放 → 下一首播放 → 加入歌单 → 下载。红心不在这里，它在最右常驻。
                歌名一行平时占满整行；按钮组透明、压在歌名上面（z-10），文字右端同步渐隐。 */}
            <span className="pointer-events-none absolute right-7 top-1/2 z-10 flex -translate-y-1/2 items-center gap-0.5 opacity-0 transition-opacity group-hover/line:pointer-events-auto group-hover/line:opacity-100 group-focus-within/line:pointer-events-auto group-focus-within/line:opacity-100">
                <button
                    type="button"
                    onClick={(event) => { event.stopPropagation(); onPlay(); }}
                    title={t('player.play')}
                    aria-label={t('player.play')}
                    className={action}
                >
                    <Play size={13} fill="currentColor" strokeWidth={1.5} />
                </button>
                {onEnqueue && (
                    <button
                        type="button"
                        onClick={(event) => { event.stopPropagation(); onEnqueue(); }}
                        title={t('queue.playNext')}
                        aria-label={t('queue.playNext')}
                        className={action}
                    >
                        <ListEnd size={13} strokeWidth={1.8} />
                    </button>
                )}
                {canOpenPlaylistPickerFor(song) && (
                    <button
                        type="button"
                        onClick={(event) => { event.stopPropagation(); openAddSongsToPlaylist([song]); }}
                        title={t('playlist.saveToPlaylist')}
                        aria-label={t('playlist.saveToPlaylist')}
                        className={action}
                    >
                        <ListPlus size={13} strokeWidth={1.8} />
                    </button>
                )}
                {canDownloadSong(song) && (
                    <button
                        type="button"
                        data-explore-action="download"
                        onClick={(event) => { event.stopPropagation(); openDownload(song); }}
                        title={t('options.playerControlSlotAction_download')}
                        aria-label={t('options.playerControlSlotAction_download')}
                        className={action}
                    >
                        <Download size={13} strokeWidth={1.8} />
                    </button>
                )}
            </span>
            {/* 常驻红心：只看 Folia 喜爱歌单有没有这首，点和播放器那颗同一套写入。 */}
            <button
                type="button"
                onClick={(event) => { event.stopPropagation(); void pressUnifiedSongLike(song); }}
                title={t(liked ? 'player.unlike' : 'player.like')}
                aria-label={t(liked ? 'player.unlike' : 'player.like')}
                aria-pressed={liked}
                className={`absolute right-0 top-1/2 grid h-6 w-6 -translate-y-1/2 place-items-center rounded-md transition-colors hover:bg-[var(--ex-tint-strong)] ${FOCUS_RING}`}
            >
                <Heart size={13} fill={liked ? 'currentColor' : 'none'} />
            </button>
        </div>
    );
};

const RankCard: React.FC<{
    item: OmniExploreItem;
    large: boolean;
    onSelect: () => void;
    onPlaySong?: (song: SongResult, queue: SongResult[]) => void;
    onEnqueue?: (song: SongResult) => void;
}> = ({ item, large, onSelect, onPlaySong, onEnqueue }) => {
    const { t } = useTranslation();
    const face = faceOf(item, t);
    const size = large ? LARGE : SMALL;
    const preview = (item.kind === 'collection' ? item.preview : undefined) as PreviewLine[] | undefined;
    const note = item.kind === 'collection' ? (item.collection.description ?? item.subtitle) : item.subtitle;
    const plays = item.kind === 'collection' ? item.collection.playCount : undefined;
    const lines = (preview ?? []).slice(0, large ? 8 : 3);
    const queue = lines.flatMap(line => (line.song ? [line.song] : []));
    // 封面用第一首歌的封面（排行榜自己的图是张海报，不是歌）；没有就用集合封面
    const coverUrl = lines.find(line => line.coverUrl)?.coverUrl ?? face.pictureUrl;

    return (
        <motion.div
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.35, ease: [0.16, 1, 0.3, 1] }}
            data-explore-card={face.kind}
            className={`flex w-full flex-col rounded-2xl border border-[var(--ex-line)] bg-[var(--ex-tint)] p-4 ${large ? 'sm:col-span-2 lg:col-span-3' : ''}`}
        >
            <button
                type="button"
                onClick={onSelect}
                title={face.title}
                className="block w-full rounded-md text-left outline-none focus-visible:ring-2 focus-visible:ring-[color:var(--text-primary)]"
            >
                <span className={`block min-w-0 truncate font-semibold leading-snug ${size.title}`}>{face.title}</span>
                {note && (
                    <span
                        title={note}
                        className="mt-0.5 block min-w-0 truncate text-[11px] leading-snug text-[color:var(--ex-soft)]"
                    >
                        {note}
                    </span>
                )}
            </button>
            <div className={`mt-3 flex min-w-0 gap-4 ${large ? 'items-stretch' : 'items-start'}`}>
                <StackedCover url={coverUrl} size={size.cover} large={large} plays={plays} label={face.title} onSelect={onSelect} />
                <div className={`grid min-w-0 flex-1 content-center gap-x-5 gap-y-1 ${size.rows}`}>
                    {lines.map((line, index) => (
                        <EntryRow
                            key={`${line.title}-${index}`}
                            line={line}
                            index={index}
                            size={size}
                            song={line.song}
                            {...(line.song && onPlaySong ? { onPlay: () => onPlaySong(line.song!, queue.length ? queue : [line.song!]) } : {})}
                            {...(line.song && onEnqueue ? { onEnqueue: () => onEnqueue(line.song!) } : {})}
                        />
                    ))}
                    {lines.length === 0 && face.subtitle && (
                        <span className="line-clamp-3 text-[12px] text-[color:var(--ex-soft)]">{face.subtitle}</span>
                    )}
                </div>
            </div>
        </motion.div>
    );
};

export const GridBody: React.FC<BodyProps & {
    onPlaySong?: (song: SongResult, queue: SongResult[]) => void;
    onEnqueue?: (song: SongResult) => void;
    /** 首页的第一项做大卡；之后每页全是等大卡 */
    leadFirst?: boolean;
}> = ({ items, keys, onSelect, onPlaySong, onEnqueue, leadFirst = true }) => (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 min-[1536px]:grid-cols-4 min-[2100px]:grid-cols-5">
        {items.map((item, index) => (
            <RankCard
                key={keys[index] ?? index}
                item={item}
                large={leadFirst && index === 0}
                onSelect={() => onSelect(item)}
                {...(onPlaySong ? { onPlaySong } : {})}
                {...(onEnqueue ? { onEnqueue } : {})}
            />
        ))}
    </div>
);
