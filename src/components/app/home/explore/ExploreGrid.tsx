import React from 'react';
import { motion } from 'framer-motion';
import type { OmniExploreItem } from '../../../../types/onlineMusic';
import { Picture } from './ExploreParts';
import { faceOf } from './exploreFace';
import type { BodyProps } from './ExploreParts';
import { useTranslation } from 'react-i18next';

// src/components/app/home/explore/ExploreGrid.tsx
// A section drawn as a grid of cards, the first of them large (form 'lead-grid').
// A card here is a collection with a few of its entries listed beside the cover: the heading and
// what the source says about it on top, the cover on the left, the entries on the right. That is
// how a chart section reads best: one chart large, the rest beside it, three songs each.
// Entries of a section that carry no `preview` fall back to cover, title and subtitle.

const LARGE = { cover: 'h-[132px] w-[132px] md:h-[148px] md:w-[148px]', title: 'text-[15px]', line: 'text-[13px]' };
const SMALL = { cover: 'h-[76px] w-[76px]', title: 'text-[13px]', line: 'text-[12px]' };

const PreviewCard: React.FC<{ item: OmniExploreItem; large: boolean; onSelect: () => void }> = ({ item, large, onSelect }) => {
    const { t } = useTranslation();
    const face = faceOf(item, t);
    const preview = item.kind === 'collection' ? item.preview : undefined;
    const note = item.kind === 'collection' ? (item.collection.description ?? item.subtitle) : item.subtitle;
    const size = large ? LARGE : SMALL;
    return (
        <motion.button
            type="button"
            data-explore-card={face.kind}
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.35, ease: [0.16, 1, 0.3, 1] }}
            onClick={onSelect}
            title={face.title}
            className={`group flex w-full flex-col rounded-2xl border border-[var(--ex-line)] bg-[var(--ex-tint)] p-4 text-left outline-none transition-colors hover:border-[color:var(--ex-soft)] focus-visible:ring-2 focus-visible:ring-[color:var(--text-primary)] ${large ? 'sm:col-span-2 lg:col-span-3' : ''}`}
        >
            <span className="flex items-baseline gap-3">
                <span className={`min-w-0 flex-1 truncate font-semibold leading-snug ${size.title}`}>{face.title}</span>
                {note && <span className="shrink-0 text-[11px] text-[color:var(--ex-soft)]">{note}</span>}
            </span>
            <span className="mt-3 flex min-w-0 gap-3">
                <span className={`relative shrink-0 overflow-hidden rounded-xl bg-[var(--ex-tint-strong)] ${size.cover}`}>
                    <Picture url={face.pictureUrl} size={large ? 480 : 240} className="h-full w-full" />
                    <span className="absolute inset-0 flex items-center justify-center bg-black/0 opacity-0 transition-all duration-300 group-hover:bg-black/25 group-hover:opacity-100">
                        <span className="grid h-10 w-10 place-items-center rounded-full bg-white text-[11px] text-black shadow-lg">▶</span>
                    </span>
                </span>
                <span className="flex min-w-0 flex-1 flex-col justify-center gap-1">
                    {(preview ?? []).slice(0, 3).map((line, index) => (
                        <span key={`${line.title}-${index}`} className={`flex min-w-0 items-baseline gap-2 ${size.line}`}>
                            <span className="w-3 shrink-0 text-[color:var(--ex-soft)]">{index + 1}</span>
                            <span className="truncate">{line.title}</span>
                            {line.artist && <span className="shrink-0 truncate text-[color:var(--ex-soft)]">- {line.artist}</span>}
                        </span>
                    ))}
                    {!(preview ?? []).length && face.subtitle && (
                        <span className="line-clamp-3 text-[12px] text-[color:var(--ex-soft)]">{face.subtitle}</span>
                    )}
                </span>
            </span>
        </motion.button>
    );
};

export const GridBody: React.FC<BodyProps> = ({ items, keys, onSelect }) => (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {items.map((item, index) => (
            <PreviewCard key={keys[index] ?? index} item={item} large={index === 0} onSelect={() => onSelect(item)} />
        ))}
    </div>
);
