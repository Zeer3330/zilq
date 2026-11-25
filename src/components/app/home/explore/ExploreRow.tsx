import React, { useRef } from 'react';
import { motion } from 'framer-motion';
import { useTranslation } from 'react-i18next';
import { Play, RotateCw } from 'lucide-react';
import type { SongResult } from '../../../../types';
import type { OmniExploreItem } from '../../../../types/onlineMusic';
import { ActionMark, DurationChip, FOCUS_RING, Hairline, Picture, Record, Sheen, Uncovered, MORPH_TITLE, formatPlays, morphSourceOf, scrollPlaceToStart, useRow, type BodyProps, type RowBodyProps } from './ExploreParts';
import { faceOf, type Face } from './exploreFace';
import { BeatRing, LEVELS_CHIP, Levels, usePlaying, useSound } from './ExplorePlaying';
import { BAND, BODY, CAPTION, TILE, fromAfar, useArrivals, useRevealGrowth, type Arrival } from './exploreMotion';

// src/components/app/home/explore/ExploreRow.tsx
// The bodies of every section but the one that opens the page. A row of pictures that scrolls
// sideways, each picture in its own proportions (a video still wide, an artist round, any
// other cover square) and all of one height; and, for a section of a single entry, a band.

const CARD_WIDTH = { wide: 'w-[288px]', square: 'w-[162px]', round: 'w-[162px]' } as const;
// How many places a row holds open while further entries are read.
const GHOST_TILES = 4;
/** How many degrees a row's picture leans to the pointer at most. */
const TILT = 6;

// A place in a row. What stands in it moves inside it: a row comes to rest on the edges of its
// places, and it would follow one that moved itself.
const Place: React.FC<{ shape: Face['shape']; children: React.ReactNode }> = ({ shape, children }) => (
    <div data-explore-place className={`shrink-0 snap-start ${CARD_WIDTH[shape]}`}>{children}</div>
);

/** How many of a collection's songs its card names when pointed at. */
const PREVIEW_LINES = 3;

const Card: React.FC<{
    item: OmniExploreItem;
    arrival: Arrival;
    onSelect: () => void;
    onPlaySong?: (song: SongResult, queue: SongResult[]) => void;
    onEnqueue?: (song: SongResult) => void;
    /** 自适应宽度的一格（'row-fit'）：封面跟着格子走方形，不再固定 162px */
    filled?: boolean;
}> = ({ item, arrival, onSelect, onPlaySong, onEnqueue, filled = false }) => {
    const { t } = useTranslation();
    const face = faceOf(item, t);
    const isRound = face.shape === 'round';
    // 圆形的（歌手）不铺一页歌单信息：它没有歌单可言。
    const round = isRound ? 'rounded-full' : 'rounded-2xl';
    const own = useRef<HTMLDivElement>(null);
    const playing = usePlaying(item);
    useSound(own, playing);
    // 推荐歌单这类集合：封面上角压播放量，标题下的那行就不写了（参考平台自己的样子，
    // 播放量已经说明分量，再挂一行「歌单 / 群星」只是噪音）。没有播放量的条目保持原样。
    const plays = item.kind === 'collection' ? formatPlays(item.collection.playCount) : '';
    const quietCaption = Boolean(plays);
    // 指上去时，封面上换成它自己的前三首：歌名一行一首，点一首就放那一首。
    const lines = item.kind === 'collection' && !isRound ? (item.preview ?? []).slice(0, PREVIEW_LINES) : [];
    const songs = lines.flatMap(line => (line.song ? [line.song] : []));
    const frame = filled ? 'aspect-square w-full' : 'h-[162px]';

    const card = (
        <motion.div
            ref={own}
            variants={TILE}
            custom={arrival}
            transformTemplate={fromAfar}
            {...morphSourceOf(item)}
            data-explore-card={face.kind}
            data-explore-order={arrival.order}
            data-explore-playing={playing ?? undefined}
            aria-current={playing ? 'true' : undefined}
            title={face.title}
            className="group block w-full text-left outline-none"
        >
            {/* What leans to the pointer and takes the beat: the picture in its frame, and what stands behind and around it. */}
            <span data-explore-tilt={TILT} data-explore-beat className={`relative block ${frame} group-hover:-translate-y-1`}>
                {face.kind === 'album' && face.pictureUrl && <Record />}
                {playing && <BeatRing round={round} />}
                <span className={`relative block h-full overflow-hidden bg-[var(--ex-tint)] transition-shadow duration-300 ease-out group-hover:shadow-[0_24px_40px_-24px_rgba(0,0,0,0.75)] ${round}`}>
                    <Uncovered arrival={arrival}><Picture url={face.pictureUrl} size={480} className="h-full w-full" /></Uncovered>
                    {/* 整张封面就是「打开这个歌单」 */}
                    <button type="button" onClick={onSelect} aria-label={face.title} className="absolute inset-0 cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[color:var(--text-primary)]" />
                    {item.kind === 'song' && (
                        <span className="absolute inset-0 flex items-center justify-center bg-black/0 opacity-0 transition-all duration-300 group-hover:bg-black/30 group-hover:opacity-100 group-focus-visible:opacity-100">
                            <ActionMark isSong className="explore-float h-11 w-11 bg-white text-black" />
                        </span>
                    )}
                    {/* 集合的播放量：左上角一小条，和平台自己画的位置一致 */}
                    {plays && (
                        <span className="pointer-events-none absolute left-2 top-2 flex items-center gap-1 rounded-full bg-black/45 px-1.5 py-0.5 text-[10.5px] font-medium leading-none text-white backdrop-blur-[2px]">
                            <RotateCw size={9} strokeWidth={2.6} className="opacity-85" />
                            {plays}
                        </span>
                    )}
                    {/* 指上去：封面上换成前言加前三首，右下角是整张歌单的播放钮 */}
                    {lines.length > 0 && (
                        <span className="invisible absolute inset-0 flex flex-col rounded-[inherit] bg-[linear-gradient(180deg,rgba(14,14,16,0.80),rgba(14,14,16,0.93))] p-2.5 opacity-0 transition-opacity duration-200 group-hover:visible group-hover:opacity-100 group-focus-within:visible group-focus-within:opacity-100">
                            <span className="line-clamp-2 text-[12.5px] font-semibold leading-snug text-white">{face.title}</span>
                            {face.subtitle && <span className="mt-1.5 line-clamp-1 text-[10.5px] leading-snug text-white/55">{face.subtitle}</span>}
                            <span className="mt-1.5 flex min-h-0 flex-col gap-[3px] pr-7">
                                {lines.map((line, index) => {
                                    const song = line.song;
                                    return (
                                        <button
                                            key={`${line.title}-${index}`}
                                            type="button"
                                            disabled={!song || !onPlaySong}
                                            title={line.artist ? `${line.title} - ${line.artist}` : line.title}
                                            onClick={() => song && onPlaySong?.(song, songs.length > 0 ? songs : [song])}
                                            className="flex min-w-0 items-baseline gap-1.5 text-left text-[11px] leading-snug text-white/85 transition-colors hover:text-white disabled:cursor-default disabled:hover:text-white/85"
                                        >
                                            <span className="w-2 shrink-0 text-white/40">{index + 1}</span>
                                            <span className="truncate">{line.title}</span>
                                        </button>
                                    );
                                })}
                            </span>
                            {songs.length > 0 && onPlaySong && (
                                <button
                                    type="button"
                                    onClick={() => onPlaySong(songs[0]!, songs)}
                                    aria-label={face.title}
                                    title={face.title}
                                    className="absolute bottom-2 right-2.5 grid h-8 w-8 place-items-center text-white transition-transform duration-200 hover:scale-110"
                                >
                                    <Play size={20} fill="currentColor" strokeWidth={0} />
                                </button>
                            )}
                        </span>
                    )}
                    {playing
                        ? <Levels className={`bottom-2 right-2 ${LEVELS_CHIP}`} />
                        : <DurationChip durationMs={face.durationMs} className="bottom-2 right-2 transition-opacity duration-300 group-hover:opacity-0" />}
                    <Hairline />
                    <Sheen />
                </span>
            </span>
            <motion.span variants={CAPTION} custom={arrival} className={`mt-3 block ${isRound ? 'text-center' : 'pr-2'}`}>
                <button type="button" onClick={onSelect} className="block w-full text-left">
                    <span {...MORPH_TITLE} className="line-clamp-2 text-sm font-medium leading-snug">{face.title}</span>
                </button>
                {face.subtitle && !quietCaption && <span className="mt-1 line-clamp-2 block text-xs text-[color:var(--ex-soft)]">{face.subtitle}</span>}
            </motion.span>
        </motion.div>
    );

    return filled ? card : <Place shape={face.shape}>{card}</Place>;
};

// The place of a picture that is being read, in the shape of the row's last one.
const GhostTile: React.FC<{ shape: Face['shape']; arrival: Arrival }> = ({ shape, arrival }) => (
    <Place shape={shape}>
        <motion.span variants={TILE} custom={arrival} transformTemplate={fromAfar} data-explore-ghost className="block">
            <span className={`block h-[162px] animate-pulse bg-[var(--ex-tint-strong)] ${shape === 'round' ? 'rounded-full' : 'rounded-2xl'}`} />
            <span className="mt-3 block h-3 w-4/5 animate-pulse rounded-full bg-[var(--ex-tint-strong)]" />
            <span className="mt-2 block h-2.5 w-1/2 animate-pulse rounded-full bg-[var(--ex-tint)]" />
        </motion.span>
    </Place>
);

export const RowBody: React.FC<RowBodyProps> = props => {
    const { items, keys, base, leave, calm, there, turns, isLoadingMore, onSelect, fade } = props;
    const { t } = useTranslation();
    const { own, onScroll } = useRow(props);
    const arrivalOf = useArrivals(keys, base, calm, 0, there, turns);
    // The first of the places asked for is brought to the row's start.
    useRevealGrowth(keys, isLoadingMore, before => {
        scrollPlaceToStart(own.current, before, calm);
    });
    const lastShape = faceOf(items[items.length - 1], t).shape;

    return (
        <motion.div
            ref={own}
            data-explore-row
            data-explore-body
            variants={BODY}
            custom={leave}
            initial="away"
            animate="here"
            exit="gone"
            onScroll={onScroll}
            className="-mx-2 flex snap-x scroll-px-2 items-start gap-5 overflow-x-auto px-2 pb-7 pt-2 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
            style={{ maskImage: fade, WebkitMaskImage: fade }}
        >
            {items.map((item, index) => <Card key={keys[index]} item={item} arrival={arrivalOf(keys[index])} onSelect={() => onSelect(item)} />)}
            {isLoadingMore && Array.from({ length: GHOST_TILES }, (_, index) => (
                <GhostTile key={`ghost-${index}`} shape={lastShape} arrival={{ order: index, base: 0, calm }} />
            ))}
        </motion.div>
    );
};

// A section of one entry: the entry as a band.
// A row whose cards are sized to fill its width: as many across as fit at `columns`, all of them
// stretching to share the width. It has no sideways scroll — what does not fit in a page is on the
// next one, turned by the arrows in the section's heading row (ExploreSections.tsx measures for it).
export const FitRowBody: React.FC<BodyProps & {
    columns: number;
    onPlaySong?: (song: SongResult, queue: SongResult[]) => void;
    onEnqueue?: (song: SongResult) => void;
}> = ({ items, keys, base, leave, calm, there, turns, columns, onSelect, onPlaySong, onEnqueue }) => {
    const arrivalOf = useArrivals(keys, base, calm, 0, there, turns);
    return (
        <motion.div
            data-explore-body
            data-explore-fit-row
            variants={BODY}
            custom={leave}
            initial="away"
            animate="here"
            exit="gone"
            className="grid items-start gap-5 pb-2 pt-2"
            style={{ gridTemplateColumns: `repeat(${Math.max(1, columns)}, minmax(0, 1fr))` }}
        >
            {/* 一页的格子数照满铺算：最后一页不满时留空位，免得剩下的卡被拉大成整行 */}
            {Array.from({ length: Math.max(columns, items.length) }, (_, index) => {
                const item = items[index];
                return item
                    ? (
                        <Card
                            key={keys[index]}
                            item={item}
                            arrival={arrivalOf(keys[index])}
                            onSelect={() => onSelect(item)}
                            filled
                            {...(onPlaySong ? { onPlaySong } : {})}
                            {...(onEnqueue ? { onEnqueue } : {})}
                        />
                    )
                    : <span key={`empty-${index}`} aria-hidden />;
            })}
        </motion.div>
    );
};

export const SoloBody: React.FC<BodyProps> = ({ items, base, leave, calm, there, turns, onSelect }) => {
    const { t } = useTranslation();
    const [only] = items;
    const face = faceOf(only, t);
    const arrival: Arrival = { order: 0, base, calm, there, turns };
    const own = useRef<HTMLButtonElement>(null);
    const playing = usePlaying(only);
    useSound(own, playing);
    return (
        <motion.div data-explore-body variants={BODY} custom={leave} initial="away" animate="here" exit="gone">
        <motion.button
            ref={own}
            type="button"
            {...morphSourceOf(only)}
            data-explore-card={face.kind}
            data-explore-playing={playing ?? undefined}
            aria-current={playing ? 'true' : undefined}
            variants={BAND}
            custom={arrival}
            title={face.title}
            onClick={() => onSelect(only)}
            className={`group flex w-full max-w-3xl items-center gap-5 rounded-3xl bg-[var(--ex-tint)] p-3.5 pr-6 text-left transition-colors duration-300 hover:bg-[var(--ex-tint-strong)] ${FOCUS_RING}`}
        >
            <span data-explore-beat className={`relative block h-[108px] shrink-0 overflow-hidden bg-[var(--ex-tint)] ${face.shape === 'wide' ? 'w-48 rounded-2xl' : face.shape === 'round' ? 'w-[108px] rounded-full' : 'w-[108px] rounded-2xl'}`}>
                <Uncovered arrival={arrival}><Picture url={face.pictureUrl} size={480} className="h-full w-full" /></Uncovered>
                {playing ? <Levels className={`bottom-2 right-2 ${LEVELS_CHIP}`} /> : <DurationChip durationMs={face.durationMs} className="bottom-2 right-2" />}
                <Hairline />
            </span>
            <motion.span variants={CAPTION} custom={arrival} className="block min-w-0 flex-1">
                <span {...MORPH_TITLE} className="line-clamp-2 text-lg font-semibold leading-snug tracking-tight">{face.title}</span>
                {face.subtitle && <span className="mt-1 block truncate text-sm text-[color:var(--ex-soft)]">{face.subtitle}</span>}
            </motion.span>
            <ActionMark
                isSong={only.kind === 'song'}
                className="h-12 w-12 transition-transform duration-300 group-hover:scale-110"
                style={{ backgroundColor: 'var(--text-primary)', color: 'var(--bg-color)' }}
            />
        </motion.button>
        </motion.div>
    );
};
