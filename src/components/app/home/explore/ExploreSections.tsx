import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { useTranslation } from 'react-i18next';
import { ChevronLeft, ChevronRight, Loader2, Play, Plus } from 'lucide-react';
import type { SongResult } from '../../../../types';
import type { OmniCollection, OmniExploreItem, OmniExploreSection } from '../../../../types/onlineMusic';
import { useReducedMotionFor } from '../../../../hooks/useReducedMotionFor';
import { LeadBody } from './ExploreLead';
import { EXPLORE_PILL, EXPLORE_SERIF, keysOf } from './ExploreParts';
import { FitRowBody, RowBody, SoloBody } from './ExploreRow';
import { GridBody } from './ExploreGrid';
import { SongGridBody } from './ExploreSongGrid';
import { playWholeSection } from '../../../../services/playback/explorePlayback';
import { RULE, SECTION, TITLE, sectionBase, sectionLeave, type Arrival } from './exploreMotion';

// src/components/app/home/explore/ExploreSections.tsx
// The sections of the explore tab, one under another. The page's first section opens it
// (ExploreLead.tsx); every other one is a row of pictures, or a band where it holds a single
// entry (ExploreRow.tsx). A section is one height whatever it holds: what does not fit beside
// what is shown stands to the right, and the section's arrows scroll to it. A song plays with the songs of its section as the queue; any other
// entry opens its collection.
// A section is its heading: the heading stays where it is from one read of the page to the
// next, and what stands under it is exchanged (exploreMotion.ts says how everything moves).

export { EXPLORE_PILL, EXPLORE_TOKENS } from './ExploreParts';

// How far a row's cards fade out at an end that hides more of them.
const FADE = '56px';

// A 'lead-grid' section turns one page at a time: the first one opens with the big card and six
// equal ones beside it (three columns, two rows), every page after it holds nine equal cards.
const GRID_LEAD = 7;
const GRID_PAGE = 9;
// A 'row-fit' section fits as many cards of this width across as it can, then stretches them to fill
// the row: the last one is never cut off, it turns over with the next page instead.
const FIT_MIN = 150;
const FIT_GAP = 20;
// A 'song-grid' section is a grid of equal song tiles, two columns and four rows a page.
const SONG_GRID_COLUMNS = 2;
const SONG_GRID_ROWS = 4;
const SONG_GRID_PAGE = SONG_GRID_COLUMNS * SONG_GRID_ROWS;

/** How many pages a grid of `count` entries takes. */
const gridPagesOf = (count: number): number => (count <= GRID_LEAD ? 1 : 1 + Math.ceil((count - GRID_LEAD) / GRID_PAGE));

type Form = 'solo' | 'lead' | 'lead-grid' | 'row' | 'row-fit' | 'song-grid';

interface ShelfProps {
    section: OmniExploreSection;
    form: Form;
    /** Which read the section's entries are of: entries of another read take these ones' place. */
    batch: string;
    /** How the section itself arrives. */
    arrival: Arrival;
    /** Seconds the section's entries wait before the first of them arrives, and before they leave. */
    base: number;
    leave: number;
    /** The entries the section holds when it is first shown arrive, rather than being there. */
    enters: boolean;
    /** Another page is being read in place of this one. */
    isStale: boolean;
    isLoadingMore: boolean;
    /** What ends the heading row of the page's first section: room for the page's own controls. */
    pageControls?: React.ReactNode;
    onSelect: (item: OmniExploreItem, section: OmniExploreSection) => void;
    onPlaySong: (song: SongResult, queue: SongResult[]) => void;
    onEnqueue?: (song: SongResult) => void;
    onLoadMore: (sectionId: string) => void;
}

// A section: its heading, with "more" beside it where the section has further entries (unless it
// already turns pages with its own arrows), and under it the entries of the read at hand.
const Shelf: React.FC<ShelfProps> = ({ section, form, batch, arrival, base, leave, enters, isStale, isLoadingMore, pageControls, onSelect, onPlaySong, onEnqueue, onLoadMore }) => {
    const { t } = useTranslation();
    const keys = useMemo(() => keysOf(section.items), [section.items]);
    // Two forms turn their entries page by page, their arrows in the heading row: a grid (7 then 9 a
    // page) and a row whose cards are sized to fill its width. Every other form shows all of them at
    // once (a plain row scrolls sideways instead, see below).
    const isGrid = form === 'lead-grid';
    const isFit = form === 'row-fit';
    const isSongGrid = form === 'song-grid';
    const fitBox = useRef<HTMLDivElement | null>(null);
    const [fitWidth, setFitWidth] = useState(0);
    // A row that fits measures itself: how many cards of its smallest width stand in it side by side.
    useLayoutEffect(() => {
        if (!isFit) return undefined;
        const element = fitBox.current;
        if (!element) return undefined;
        setFitWidth(element.clientWidth);
        const observer = new ResizeObserver(entries => setFitWidth(Math.round(entries[0]?.contentRect.width ?? 0)));
        observer.observe(element);
        return () => observer.disconnect();
    }, [isFit]);
    const fitPerPage = Math.max(1, Math.floor((fitWidth + FIT_GAP) / (FIT_MIN + FIT_GAP)));
    const pages = isGrid ? gridPagesOf(section.items.length) : isSongGrid ? Math.max(1, Math.ceil(section.items.length / SONG_GRID_PAGE))
        : isFit ? Math.max(1, Math.ceil(section.items.length / fitPerPage)) : 1;
    // A section that turns pages has its own arrows in the heading: it needs no "more" button beside them.
    const hasPager = (isGrid || isFit || isSongGrid) && pages > 1;
    const [page, setPage] = useState(0);
    // (Another read of the page, or the same section with other entries, opens at its first page again.
    // Depended on by count, not by array identity: a read hands in a new array each time.)
    useEffect(() => { setPage(0); }, [batch, section.items.length, form]);
    const pageAt = Math.min(page, pages - 1);
    const from = isGrid ? (pageAt === 0 ? 0 : GRID_LEAD + (pageAt - 1) * GRID_PAGE) : isSongGrid ? pageAt * SONG_GRID_PAGE
        : isFit ? pageAt * fitPerPage : 0;
    const to = isGrid ? (pageAt === 0 ? GRID_LEAD : from + GRID_PAGE) : isSongGrid ? from + SONG_GRID_PAGE
        : isFit ? from + fitPerPage : section.items.length;
    const paged = isGrid || isFit || isSongGrid;
    const shownItems = paged ? section.items.slice(from, to) : section.items;
    const shownKeys = paged ? keys.slice(from, to) : keys;
    // 一栏歌曲的「播放全部」：用整栏的歌新建队列，从第一首播起。
    const songQueue = useMemo(() => (isSongGrid
        ? section.items.flatMap(item => (item.kind === 'song' ? [item.song] : [])) : []), [isSongGrid, section.items]);
    // The element that scrolls sideways (a band has none), and which of its ends hide further entries.
    const row = useRef<HTMLDivElement | null>(null);
    const [hidden, setHidden] = useState({ before: false, after: false });
    const measure = useCallback(() => {
        const element = row.current;
        const before = Boolean(element) && element!.scrollLeft > 1;
        const after = Boolean(element) && element!.scrollLeft + element!.clientWidth < element!.scrollWidth - 1;
        setHidden(current => (current.before === before && current.after === after ? current : { before, after }));
    }, []);
    const scrollRow = (direction: -1 | 1) => {
        const element = row.current;
        if (element) element.scrollBy({ left: direction * element.clientWidth * 0.8, behavior: 'smooth' });
    };
    const fade = hidden.before || hidden.after
        ? `linear-gradient(to right, ${hidden.before ? `transparent, black ${FADE}` : 'black, black'}, ${hidden.after ? `black calc(100% - ${FADE}), transparent` : 'black, black'})`
        : undefined;
    // The entries of a later read come as soon as the ones before them have left, and turn in where those turned away.
    const firstBatch = useRef(batch);
    const isFirstBatch = batch === firstBatch.current;
    const body = {
        items: shownItems, keys: shownKeys, base: isFirstBatch ? base : 0, leave, calm: arrival.calm, there: !enters && isFirstBatch, turns: !isFirstBatch, isLoadingMore,
        onSelect: (item: OmniExploreItem) => onSelect(item, section),
    };

    return (
        <motion.section data-explore-shelf data-explore-order={arrival.order} variants={SECTION} custom={arrival} initial="away" animate="here" exit="gone">
            {/* More room after the section that opens the page than between the others. */}
            <div className={form === 'lead' ? 'pb-[72px]' : 'pb-14'}>
                <div className="mb-5 flex items-center gap-2.5">
                    {/* The heading is what its title comes up from under. It is higher than the row, so that no stroke
                        of the title is cut, and takes the row's height of it: the row is as high as its buttons. */}
                    <h2 className="-my-1 min-w-0 overflow-hidden text-[28px] font-medium leading-10 tracking-[0.01em]" style={{ fontFamily: EXPLORE_SERIF }}>
                        <motion.span variants={TITLE} custom={arrival} className="block truncate">{section.title}</motion.span>
                    </h2>
                    <motion.span aria-hidden variants={RULE} custom={arrival} data-explore-rule className="ml-1 h-px min-w-6 flex-1 origin-left bg-[var(--ex-line)]" />
                    {section.moreCursor && !hasPager && (
                        <button type="button" data-explore-more disabled={isLoadingMore || isStale} onClick={() => onLoadMore(section.id)} className={`flex h-8 shrink-0 items-center gap-1.5 px-3.5 ${EXPLORE_PILL}`}>
                            {isLoadingMore ? <Loader2 size={13} className="animate-spin" /> : <Plus size={13} />}
                            <span>{t('home.exploreMore')}</span>
                        </button>
                    )}
                    {/* 一栏歌曲的「播放全部」：把整栏歌插进唯一的播放队列（按加入队列设置的位置），不新建队列。 */}
                    {isSongGrid && songQueue.length > 0 && (
                        <button
                            type="button"
                            data-explore-play-all
                            disabled={isStale}
                            onClick={() => playWholeSection(songQueue)}
                            title={t('playAll')}
                            aria-label={t('playAll')}
                            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[var(--text-primary)] text-[color:var(--bg-color)] transition-transform hover:scale-105 disabled:cursor-default disabled:opacity-40 disabled:hover:scale-100"
                        >
                            <Play size={16} fill="currentColor" className="translate-x-px" />
                        </button>
                    )}
                    {/* A grid or a fitted row turns its pages here: round arrows at the row's end, the same place a
                        row puts its scroll ones. Both are always drawn, greyed out at the ends. */}
                    {hasPager && (
                        <div data-explore-pager className="ml-1 flex shrink-0 items-center gap-1.5">
                            {([-1, 1] as const).map(direction => (
                                <button
                                    key={direction}
                                    type="button"
                                    data-explore-page={direction < 0 ? 'back' : 'on'}
                                    disabled={direction < 0 ? pageAt === 0 : pageAt >= pages - 1}
                                    onClick={() => setPage(pageAt + direction)}
                                    aria-label={t(direction < 0 ? 'home.exploreScrollLeft' : 'home.exploreScrollRight')}
                                    className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-[var(--ex-line)] text-[color:var(--ex-soft)] transition-colors hover:border-[var(--ex-soft)] hover:text-[color:var(--text-primary)] disabled:opacity-25 disabled:hover:border-[var(--ex-line)] disabled:hover:text-[color:var(--ex-soft)]"
                                >
                                    {direction < 0 ? <ChevronLeft size={16} /> : <ChevronRight size={16} />}
                                </button>
                            ))}
                        </div>
                    )}
                    {(hidden.before || hidden.after) && ([-1, 1] as const).map(direction => (
                        <button
                            key={direction}
                            type="button"
                            data-explore-scroll={direction < 0 ? 'left' : 'right'}
                            disabled={direction < 0 ? !hidden.before : !hidden.after}
                            onClick={() => scrollRow(direction)}
                            aria-label={t(direction < 0 ? 'home.exploreScrollLeft' : 'home.exploreScrollRight')}
                            className={`flex h-8 w-8 shrink-0 items-center justify-center disabled:opacity-30 ${EXPLORE_PILL}`}
                        >
                            {direction < 0 ? <ChevronLeft size={16} /> : <ChevronRight size={16} />}
                        </button>
                    ))}
                    {pageControls}
                </div>
                {/* The entries wait, dimmed and out of reach, while the ones that will take their place are read. */}
                <motion.div
                    ref={fitBox}
                    data-explore-waiting={isStale || undefined}
                    inert={isStale}
                    initial={false}
                    animate={{ opacity: isStale ? 0.6 : 1 }}
                    transition={{ duration: 0.3 }}
                    className={isStale ? 'explore-waiting pointer-events-none' : undefined}
                >
                    {/* Whether the first entries arrive is told to them (`there`), not to this: told here, it
                        would also hold for every entry that joins the body later. */}
                    <AnimatePresence mode="wait">
                        {/* (Where a body was left is kept apart for each form, a place among columns being none among pictures, and
                            for each read: a provider may name a section of its next page as it named one of this page.) */}
                        {form === 'row' ? <RowBody key={`${batch}:row`} {...body} sectionId={`${section.id}:${batch}:row`} holder={row} fade={fade} onMeasure={measure} />
                            : form === 'row-fit' ? <FitRowBody key={`${batch}:fit:${pageAt}`} {...body} columns={fitPerPage} onPlaySong={onPlaySong} {...(onEnqueue ? { onEnqueue } : {})} />
                            : form === 'song-grid' ? <SongGridBody key={`${batch}:songs:${pageAt}`} {...body} queue={songQueue} onPlaySong={onPlaySong} {...(onEnqueue ? { onEnqueue } : {})} />
                            : form === 'lead-grid' ? <GridBody key={`${batch}:grid:${pageAt}`} {...body} leadFirst={pageAt === 0} onPlaySong={onPlaySong} {...(onEnqueue ? { onEnqueue } : {})} />
                            : form === 'lead' ? <LeadBody key={`${batch}:lead`} {...body} sectionId={`${section.id}:${batch}:lead`} holder={row} fade={fade} onMeasure={measure} />
                                : <SoloBody key={`${batch}:solo`} {...body} />}
                    </AnimatePresence>
                </motion.div>
            </div>
        </motion.section>
    );
};

// The page that was last drawn in, section after section. Coming back to a page (the home screen is taken down
// while the player covers it) shows it as it was left, at once.
let risenPage = -1;

/** A name for each section that it keeps from one read to the next: its heading. */
// (One of the app's own sections is the same section in whichever language its heading is.)
const namesOf = (sections: OmniExploreSection[], ownSectionIds?: ReadonlySet<string>): string[] => {
    const met = new Map<string, number>();
    return sections.map(section => {
        const name = ownSectionIds?.has(section.id) ? section.id : section.title || section.id;
        const times = met.get(name) ?? 0;
        met.set(name, times + 1);
        return times === 0 ? name : `${name}#${times}`;
    });
};

interface ExploreSectionsProps {
    /** Which read of the page these are the sections of. */
    page: number;
    /** Each holds at least one entry; the first one opens the page. */
    sections: OmniExploreSection[];
    /** Which batch of its entries each section of a read shows, by the section's id: the entries of another batch take the place of the ones shown. */
    batches: Readonly<Record<string, { batch: number }>>;
    /** The sections that are the app's own, not of any read: they stay through a read of the page and do not wait for it. */
    ownSectionIds?: ReadonlySet<string>;
    /** Another page is being read in place of this one. */
    isStale: boolean;
    loadingSectionIds: string[];
    onPlaySong: (song: SongResult, queue: SongResult[]) => void;
    /** 行内「下一首播放」：宿主没给时按钮不出现 */
    onEnqueue?: (song: SongResult) => void;
    onOpenCollection: (collection: OmniCollection) => void;
    onLoadMoreOf: (sectionId: string) => void;
    /** What the first heading row ends with: room for the page's own controls, which stand over it. */
    pageControls: React.ReactNode;
}

export const ExploreSections: React.FC<ExploreSectionsProps> = ({ page, sections, batches, ownSectionIds, isStale, loadingSectionIds, onPlaySong, onEnqueue, onOpenCollection, onLoadMoreOf, pageControls }) => {
    const calm = useReducedMotionFor('uiMicroMotion');
    const [rises] = useState(() => page !== risenPage);
    useEffect(() => { risenPage = page; }, [page]);
    const names = namesOf(sections, ownSectionIds);
    // How each section arrives: the ones the page is first shown with are drawn in one after another;
    // one that joins later (again, too, after it had left) opens its room where it stands.
    const told = useRef<Map<string, Arrival> | null>(null);
    const before = told.current;
    const arrivals = new Map<string, Arrival>();
    let late = 0;
    // (The ones after the last section that was there join at the list's end.)
    const lastThere = names.reduce((last, name, index) => (before?.has(name) ? index : last), -1);
    names.forEach((name, index) => {
        arrivals.set(name, before?.get(name) ?? (before ? { order: late++, base: 0, calm, late: true, last: index > lastThere } : { order: index, base: sectionBase(index, calm), calm }));
    });
    told.current = arrivals;
    const select = useCallback((item: OmniExploreItem, section: OmniExploreSection) => {
        if (item.kind === 'collection') { onOpenCollection(item.collection); return; }
        onPlaySong(item.song, section.items.flatMap(entry => (entry.kind === 'song' ? [entry.song] : [])));
    }, [onOpenCollection, onPlaySong]);

    return (
        <div>
            <AnimatePresence initial={rises}>
                {sections.map((section, index) => {
                    const arrival = arrivals.get(names[index])!;
                    const isOwn = Boolean(ownSectionIds?.has(section.id));
                    return (
                        <Shelf
                            key={names[index]}
                            section={section}
                            form={section.form ?? (section.items.length === 1 && !section.moreCursor ? 'solo' : index === 0 ? 'lead' : 'row')}
                            batch={isOwn ? 'own' : String(batches[section.id]?.batch ?? 0)}
                            arrival={arrival}
                            // (One that opens its room shows its entries once the room is there.)
                            base={arrival.last ? sectionBase(arrival.order, calm) : arrival.late ? 0.14 : sectionBase(index, calm)}
                            leave={sectionLeave(index, calm)}
                            enters={rises || Boolean(arrival.late)}
                            isStale={isStale && !isOwn}
                            isLoadingMore={loadingSectionIds.includes(section.id)}
                            pageControls={index === 0 ? pageControls : undefined}
                            onSelect={select}
                            onPlaySong={onPlaySong}
                            {...(onEnqueue ? { onEnqueue } : {})}
                            onLoadMore={onLoadMoreOf}
                        />
                    );
                })}
            </AnimatePresence>
        </div>
    );
};
