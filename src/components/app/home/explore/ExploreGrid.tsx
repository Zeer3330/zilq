import React from 'react';
import { motion } from 'framer-motion';
import { ListStart, Play } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { SongResult } from '../../../../types';
import type { OmniExploreItem } from '../../../../types/onlineMusic';
import { Picture, type BodyProps } from './ExploreParts';
import { faceOf } from './exploreFace';

// src/components/app/home/explore/ExploreGrid.tsx
// 音源的「排行榜基础样式」（form 'lead-grid'）。
//
// 任何音源把区块写成 form: 'lead-grid' 并给条目带上 preview（歌名/歌手/歌曲本体），就得到这套版式：
//   · 首项是大卡，横跨整行，右侧两列共六首；
//   · 其余是等大卡，网格三列，每张三首；
//   · 卡左侧封面取「第一首歌的封面」，后面垫两层错位的叠片，左下角压播放量；
//   · 每行是可播放的歌曲行：点击播放（本卡预览歌曲当队列），右侧两个按钮——
//     ▷ 立即播放、▷+ 下一首播放（入队）。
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

/** 播放量：10000 以上按万/亿，和平台的说法一致 */
const formatPlays = (value: number | undefined): string => {
    if (!value || value <= 0) return '';
    if (value >= 100_000_000) return `${(value / 100_000_000).toFixed(1).replace(/\.0$/, '')}亿`;
    if (value >= 10_000) return `${(value / 10_000).toFixed(1).replace(/\.0$/, '')}万`;
    return String(value);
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
    onPlay?: () => void;
    onEnqueue?: () => void;
}> = ({ line, index, size, onPlay, onEnqueue }) => {
    const interactive = Boolean(onPlay);
    if (!interactive) {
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
    const action = 'grid h-6 w-6 shrink-0 place-items-center rounded-md text-[color:var(--ex-soft)] transition-colors hover:bg-[var(--ex-tint-strong)] hover:text-[color:var(--text-primary)]';
    return (
        <div
            className={`group/line flex min-w-0 items-center gap-2 rounded-md px-1 py-0.5 transition-colors hover:bg-[var(--ex-tint-strong)] ${size.line}`}
        >
            <button
                type="button"
                onClick={(event) => { event.stopPropagation(); onPlay?.(); }}
                title={`播放 ${line.title}`}
                className="flex min-w-0 flex-1 items-center gap-2 text-left"
            >
                <span className="w-3 shrink-0 text-[color:var(--ex-soft)]">{index + 1}</span>
                <span className="min-w-0 flex-1">
                    <span className="block truncate leading-snug">{line.title}</span>
                    {line.artist && <span className="block truncate text-[11px] leading-snug text-[color:var(--ex-soft)]">{line.artist}</span>}
                </span>
            </button>
            <button
                type="button"
                onClick={event => { event.stopPropagation(); onPlay?.(); }}
                title={`立即播放 ${line.title}`}
                aria-label={`立即播放 ${line.title}`}
                className={action}
            >
                <Play size={13} fill="currentColor" strokeWidth={1.5} />
            </button>
            {onEnqueue && (
                <button
                    type="button"
                    onClick={event => { event.stopPropagation(); onEnqueue(); }}
                    title={`下一首播放 ${line.title}`}
                    aria-label={`下一首播放 ${line.title}`}
                    className={action}
                >
                    <ListStart size={13} strokeWidth={1.8} />
                </button>
            )}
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
    const lines = (preview ?? []).slice(0, large ? 6 : 3);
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
                className="flex w-full items-baseline gap-3 rounded-md text-left outline-none focus-visible:ring-2 focus-visible:ring-[color:var(--text-primary)]"
            >
                <span className={`min-w-0 flex-1 truncate font-semibold leading-snug ${size.title}`}>{face.title}</span>
                {note && <span className="shrink-0 text-[11px] text-[color:var(--ex-soft)]">{note}</span>}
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
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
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
