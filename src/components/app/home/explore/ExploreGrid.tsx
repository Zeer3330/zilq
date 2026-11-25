import React from 'react';
import { motion } from 'framer-motion';
import { useTranslation } from 'react-i18next';
import type { SongResult } from '../../../../types';
import type { OmniExploreItem } from '../../../../types/onlineMusic';
import { Picture, type BodyProps } from './ExploreParts';
import { faceOf } from './exploreFace';

// src/components/app/home/explore/ExploreGrid.tsx
// A section drawn as a grid of cards, the first of them large across the row (form 'lead-grid').
// A card is a collection with a few of its entries beside the cover: heading and what the source
// says about it on top, the cover on the left, the entries on the right. The large card has room
// for two columns of entries; every entry is the song itself where the source hands it over, so
// pressing one plays it (the card's other entries follow it).

type PreviewLine = {
    title: string;
    artist?: string;
    song?: SongResult;
    coverUrl?: string;
};

const LARGE = {
    cover: 'h-[136px] w-[136px] md:h-[152px] md:w-[152px]',
    title: 'text-[15px] md:text-[16px]',
    line: 'text-[12.5px] md:text-[13px]',
    rows: 'sm:grid-cols-2',
};
const SMALL = {
    cover: 'h-[72px] w-[72px]',
    title: 'text-[13px]',
    line: 'text-[12px]',
    rows: '',
};

const EntryRow: React.FC<{
    line: PreviewLine;
    index: number;
    size: typeof LARGE | typeof SMALL;
    onPlay?: () => void;
}> = ({ line, index, size, onPlay }) => {
    const interactive = Boolean(onPlay);
    const content = (
        <>
            <span className="w-3 shrink-0 text-[color:var(--ex-soft)]">{index + 1}</span>
            <span className="min-w-0 flex-1">
                <span className="block truncate leading-snug">{line.title}</span>
                {line.artist && <span className="block truncate text-[11px] leading-snug text-[color:var(--ex-soft)]">{line.artist}</span>}
            </span>
            {interactive && (
                <span
                    aria-hidden
                    className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-black/45 text-[9px] text-white opacity-0 transition-opacity duration-200 group-hover/line:opacity-100"
                >
                    ▶
                </span>
            )}
        </>
    );
    if (!interactive) {
        return <span className={`flex min-w-0 items-center gap-2 ${size.line}`}>{content}</span>;
    }
    return (
        <button
            type="button"
            onClick={(event) => { event.stopPropagation(); onPlay?.(); }}
            title={`播放 ${line.title}`}
            className={`group/line flex min-w-0 items-center gap-2 rounded-md px-1 py-0.5 text-left transition-colors hover:bg-[var(--ex-tint-strong)] ${size.line}`}
        >
            {content}
        </button>
    );
};

const PreviewCard: React.FC<{
    item: OmniExploreItem;
    large: boolean;
    onSelect: () => void;
    onPlaySong?: (song: SongResult, queue: SongResult[]) => void;
}> = ({ item, large, onSelect, onPlaySong }) => {
    const { t } = useTranslation();
    const face = faceOf(item, t);
    const size = large ? LARGE : SMALL;
    const preview = (item.kind === 'collection' ? item.preview : undefined) as PreviewLine[] | undefined;
    const note = item.kind === 'collection' ? (item.collection.description ?? item.subtitle) : item.subtitle;
    // The large card has room for six entries in two columns; the others list three.
    const lines = (preview ?? []).slice(0, large ? 6 : 3);
    const queue = lines.flatMap(line => (line.song ? [line.song] : []));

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
            <div className="mt-3 flex min-w-0 gap-3">
                <button
                    type="button"
                    onClick={onSelect}
                    aria-label={face.title}
                    className="group relative shrink-0 overflow-hidden rounded-xl bg-[var(--ex-tint-strong)] outline-none focus-visible:ring-2 focus-visible:ring-[color:var(--text-primary)]"
                >
                    <span className={`block ${size.cover}`}>
                        <Picture url={face.pictureUrl} size={large ? 480 : 240} className="h-full w-full" />
                    </span>
                    <span className="absolute inset-0 flex items-center justify-center bg-black/0 opacity-0 transition-all duration-300 group-hover:bg-black/25 group-hover:opacity-100">
                        <span className="grid h-10 w-10 place-items-center rounded-full bg-white text-[11px] text-black shadow-lg">▶</span>
                    </span>
                </button>
                <div className={`grid min-w-0 flex-1 content-center gap-x-4 gap-y-1 ${size.rows}`}>
                    {lines.map((line, index) => (
                        <EntryRow
                            key={`${line.title}-${index}`}
                            line={line}
                            index={index}
                            size={size}
                            {...(line.song && onPlaySong ? { onPlay: () => onPlaySong(line.song!, queue.length ? queue : [line.song!]) } : {})}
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

export const GridBody: React.FC<BodyProps & { onPlaySong?: (song: SongResult, queue: SongResult[]) => void }> = ({ items, keys, onSelect, onPlaySong }) => (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {items.map((item, index) => (
            <PreviewCard
                key={keys[index] ?? index}
                item={item}
                large={index === 0}
                onSelect={() => onSelect(item)}
                {...(onPlaySong ? { onPlaySong } : {})}
            />
        ))}
    </div>
);
