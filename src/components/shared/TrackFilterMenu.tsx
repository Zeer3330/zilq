import React, { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Filter, Heart, RotateCcw } from 'lucide-react';
import { useTranslation } from 'react-i18next';

// src/components/shared/TrackFilterMenu.tsx
// 曲目面板的筛选：只放数据真的支撑得了的维度。
// - 喜欢程度：统一喜欢状态全来源都有，永远可用。
// - 收藏时间：只有 Folia 聚合歌单的行带 addedAt；没有时整组禁用，不做假筛选。
// 语种/流派没有可靠的曲目标签，不在这里出现。

export type TrackFilter = {
    like: 'all' | 'liked' | 'unliked';
    addedWithin: number | null; // 天数；null = 不限
};

export const DEFAULT_TRACK_FILTER: TrackFilter = { like: 'all', addedWithin: null };

const ADDED_RANGES: ReadonlyArray<{ days: number; key: string }> = [
    { days: 7, key: 'panelFilter7d' },
    { days: 30, key: 'panelFilter30d' },
    { days: 90, key: 'panelFilter3m' },
    { days: 180, key: 'panelFilter6m' },
    { days: 365, key: 'panelFilter1y' },
    { days: 365 * 2, key: 'panelFilterBefore1y' },
];

const TrackFilterMenu: React.FC<{
    filter: TrackFilter;
    onChange: (filter: TrackFilter) => void;
    /** 当前歌单的行有没有 addedAt：没有就禁用收藏时间那一组。 */
    hasAddedAt: boolean;
}> = ({ filter, onChange, hasAddedAt }) => {
    const { t } = useTranslation();
    const [isOpen, setIsOpen] = useState(false);
    const containerRef = useRef<HTMLDivElement>(null);
    const buttonRef = useRef<HTMLButtonElement>(null);
    const isActive = filter.like !== 'all' || filter.addedWithin !== null;

    useEffect(() => {
        if (!isOpen) return;
        const closeOnOutsideClick = (event: MouseEvent) => {
            if (!containerRef.current?.contains(event.target as Node)) setIsOpen(false);
        };
        document.addEventListener('mousedown', closeOnOutsideClick);
        return () => document.removeEventListener('mousedown', closeOnOutsideClick);
    }, [isOpen]);

    const likeChoices: ReadonlyArray<{ value: TrackFilter['like']; key: string }> = [
        { value: 'all', key: 'panelFilterAll' },
        { value: 'liked', key: 'panelFilterLiked' },
        { value: 'unliked', key: 'panelFilterUnliked' },
    ];

    const chip = (active: boolean, disabled = false) => ({
        className: `h-7 px-2.5 rounded-full border text-[11px] transition-colors ${
            disabled ? 'opacity-35 cursor-not-allowed'
                : active ? 'font-semibold' : 'opacity-70 hover:opacity-100 cursor-pointer'
        }`,
        style: active && !disabled ? {
            color: 'var(--text-primary)',
            backgroundColor: 'color-mix(in srgb, var(--text-primary) 12%, transparent)',
            borderColor: 'color-mix(in srgb, var(--text-primary) 28%, transparent)',
        } : { borderColor: 'color-mix(in srgb, var(--text-primary) 14%, transparent)' },
    });

    return (
        <div
            ref={containerRef}
            className="relative shrink-0"
            data-track-filter-menu
            onKeyDown={(event) => {
                if (event.key !== 'Escape' || !isOpen) return;
                event.stopPropagation();
                setIsOpen(false);
                buttonRef.current?.focus();
            }}
        >
            <button
                ref={buttonRef}
                type="button"
                onClick={() => setIsOpen(current => !current)}
                aria-label={t('localMusic.panelFilter')}
                aria-haspopup="dialog"
                aria-expanded={isOpen}
                title={t('localMusic.panelFilter')}
                className={`h-8 w-8 flex items-center justify-center rounded-full transition-colors ${
                    isOpen ? 'bg-black/10 dark:bg-white/15' : 'hover:bg-black/10 dark:hover:bg-white/10'
                }`}
                style={{ color: isActive ? 'var(--text-primary)' : 'var(--text-secondary)' }}
            >
                <Filter size={15} />
            </button>

            <AnimatePresence>
                {isOpen && (
                    <motion.div
                        initial={{ opacity: 0, y: -6, scale: 0.96 }}
                        animate={{ opacity: 1, y: 0, scale: 1 }}
                        exit={{ opacity: 0, y: -6, scale: 0.96 }}
                        transition={{ duration: 0.16, ease: 'easeOut' }}
                        role="dialog"
                        aria-label={t('localMusic.panelFilter')}
                        className="absolute right-0 top-10 z-[90] w-[17rem] rounded-2xl border p-3 shadow-xl backdrop-blur-2xl theme-glass-panel"
                    >
                        <div className="mb-2 flex items-center justify-between">
                            <span className="text-xs font-semibold">{t('localMusic.panelFilter')}</span>
                            <button type="button" onClick={() => onChange(DEFAULT_TRACK_FILTER)}
                                className="flex items-center gap-1 text-[11px] opacity-60 hover:opacity-100"
                                title={t('localMusic.panelFilterReset')}>
                                <RotateCcw size={11} />{t('localMusic.panelFilterReset')}
                            </button>
                        </div>

                        <div className="mb-1.5 text-[11px] opacity-55">{t('localMusic.panelFilterLike')}</div>
                        <div className="mb-3 flex flex-wrap gap-1.5">
                            {likeChoices.map(choice => {
                                const active = filter.like === choice.value;
                                return (
                                    <button key={choice.value} type="button" aria-pressed={active}
                                        onClick={() => onChange({ ...filter, like: choice.value })}
                                        {...chip(active)}>
                                        {choice.value === 'liked' && <Heart size={10} fill="currentColor" className="mr-1 inline text-[#f2607a]" />}
                                        {t(`localMusic.${choice.key}`)}
                                    </button>
                                );
                            })}
                        </div>

                        <div className="mb-1.5 text-[11px] opacity-55">{t('localMusic.panelFilterAdded')}</div>
                        <div className="flex flex-wrap gap-1.5">
                            <button type="button" aria-pressed={filter.addedWithin === null}
                                disabled={!hasAddedAt}
                                onClick={() => onChange({ ...filter, addedWithin: null })}
                                {...chip(filter.addedWithin === null, !hasAddedAt)}>
                                {t('localMusic.panelFilterAll')}
                            </button>
                            {ADDED_RANGES.map(range => {
                                const active = filter.addedWithin === range.days;
                                return (
                                    <button key={range.days} type="button" aria-pressed={active}
                                        disabled={!hasAddedAt}
                                        onClick={() => onChange({ ...filter, addedWithin: range.days })}
                                        {...chip(active, !hasAddedAt)}>
                                        {t(`localMusic.${range.key}`)}
                                    </button>
                                );
                            })}
                        </div>
                        {!hasAddedAt && (
                            <div className="mt-2 text-[10px] opacity-45">{t('localMusic.panelFilterAddedUnavailable')}</div>
                        )}
                    </motion.div>
                )}
            </AnimatePresence>
        </div>
    );
};

export default TrackFilterMenu;
