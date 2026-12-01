import React, { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { RotateCcw, Search, X } from 'lucide-react';
import { selectDisplaySong, usePlaybackStore } from '../stores/usePlaybackStore';
import { BILI_SOURCE, listMvSourceTabs } from './mvSources';
import { songKeyOf, useVideoBackgroundStore } from './videoBackgroundStore';

// src/videoBackground/MvCandidatePicker.tsx
// 挑片：页签分来源（B 站 + 各家声明了 mv 能力的音源），列出这首歌搜到的候选（按匹配度），
// 点一条就换过去并按这首歌记住；也可以自己改关键词重搜。
// 面板挂在应用级浮层上，播放页、K 歌页、小窗模式都能开。

const formatDuration = (seconds: number) => {
    if (!Number.isFinite(seconds) || seconds <= 0) return '--:--';
    const total = Math.round(seconds);
    return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
};

const MvCandidatePicker: React.FC = () => {
    const { t } = useTranslation();
    const open = useVideoBackgroundStore(s => s.pickerOpen);
    const setOpen = useVideoBackgroundStore(s => s.setPickerOpen);
    const candidates = useVideoBackgroundStore(s => s.candidates);
    const status = useVideoBackgroundStore(s => s.status);
    const pinned = useVideoBackgroundStore(s => s.pinned);
    const pickCandidate = useVideoBackgroundStore(s => s.pickCandidate);
    const searchCandidates = useVideoBackgroundStore(s => s.searchCandidates);
    const forgetPin = useVideoBackgroundStore(s => s.forgetPin);
    const pickerSource = useVideoBackgroundStore(s => s.pickerSource);
    const setPickerSource = useVideoBackgroundStore(s => s.setPickerSource);
    const song = usePlaybackStore(selectDisplaySong);

    const [keyword, setKeyword] = useState('');
    const [searching, setSearching] = useState(false);
    // 切页签时自动重搜：关键词随输入更新，但不作为 effect 的依赖（打字本身不触发搜索）。
    const keywordRef = useRef(keyword);
    keywordRef.current = keyword;

    useEffect(() => {
        if (!open) return;
        setKeyword('');
        keywordRef.current = '';
        const onKey = (event: KeyboardEvent) => {
            if (event.key === 'Escape') setOpen(false);
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [open, setOpen]);

    useEffect(() => {
        if (!open) return;
        let alive = true;
        setSearching(true);
        void searchCandidates(keywordRef.current, song, pickerSource).finally(() => {
            if (alive) setSearching(false);
        });
        return () => { alive = false; };
    }, [open, pickerSource, song, searchCandidates]);

    if (!open) return null;

    const tabs = listMvSourceTabs(t);
    const songKey = songKeyOf(song);
    const isPinned = Boolean(songKey && pinned[songKey]);

    const runSearch = async () => {
        setSearching(true);
        try {
            await searchCandidates(keyword, song, pickerSource);
        } finally {
            setSearching(false);
        }
    };

    return (
        <div
            className="fixed inset-0 z-[120] flex items-center justify-center bg-black/60 p-6 backdrop-blur-sm"
            onPointerDown={event => {
                if (event.target === event.currentTarget) setOpen(false);
            }}
        >
            <div className="flex max-h-[76vh] w-[min(680px,92vw)] flex-col overflow-hidden rounded-2xl border border-white/12 bg-[#14151a] text-white shadow-[0_28px_80px_rgba(0,0,0,0.6)]">
                <div className="flex items-center gap-3 border-b border-white/10 px-4 py-3">
                    <div className="min-w-0 flex-1">
                        <div className="truncate text-sm font-medium">{t('videoBackground.pickTitle')}</div>
                        <div className="truncate text-[11.5px] text-white/50">{song ? `${song.name} · ${song.artists.map(a => a.name).join(' / ')}` : t('videoBackground.pickNoSong')}</div>
                    </div>
                    {isPinned && (
                        <button
                            type="button"
                            className="shrink-0 rounded-lg border border-white/12 px-2.5 py-1 text-[11.5px] text-white/70 hover:bg-white/10 hover:text-white"
                            onClick={() => forgetPin(song)}
                        >
                            {t('videoBackground.pickForget')}
                        </button>
                    )}
                    <button
                        type="button"
                        className="flex h-7 w-7 items-center justify-center rounded-lg text-white/60 hover:bg-white/10 hover:text-white"
                        onClick={() => setOpen(false)}
                        aria-label={t('videoBackground.pickClose')}
                    >
                        <X size={15} />
                    </button>
                </div>

                <div className="flex items-center gap-1 border-b border-white/10 px-4 pt-2">
                    {tabs.map(tab => (
                        <button
                            key={tab.id}
                            type="button"
                            onClick={() => setPickerSource(tab.id)}
                            className={`-mb-px shrink-0 border-b-2 px-2.5 pb-2 pt-1 text-[12px] transition-colors ${tab.id === pickerSource
                                ? 'border-white/80 text-white'
                                : 'border-transparent text-white/45 hover:text-white/80'}`}
                        >
                            {tab.label}
                        </button>
                    ))}
                </div>

                <div className="flex items-center gap-2 border-b border-white/10 px-4 py-2.5">
                    <input
                        value={keyword}
                        onChange={event => setKeyword(event.target.value)}
                        onKeyDown={event => {
                            if (event.key === 'Enter') void runSearch();
                        }}
                        placeholder={t('videoBackground.pickSearchPlaceholder')}
                        spellCheck={false}
                        className="min-w-0 flex-1 rounded-lg border border-white/12 bg-white/5 px-3 py-1.5 text-[12.5px] text-white outline-none placeholder:text-white/35 focus:border-white/30"
                    />
                    <button
                        type="button"
                        className="flex shrink-0 items-center gap-1.5 rounded-lg border border-white/12 px-3 py-1.5 text-[12px] text-white/75 hover:bg-white/10 hover:text-white disabled:opacity-40"
                        onClick={() => void runSearch()}
                        disabled={searching}
                    >
                        {searching ? <RotateCcw size={13} className="animate-spin" /> : <Search size={13} />}
                        {t('videoBackground.pickSearch')}
                    </button>
                </div>

                <div className="min-h-0 flex-1 overflow-y-auto p-2">
                    {candidates.length === 0 ? (
                        <div className="px-3 py-10 text-center text-[12.5px] text-white/45">
                            {t('videoBackground.pickEmpty')}
                        </div>
                    ) : candidates.map(candidate => {
                        const current = candidate.bvid === status.bvid;
                        return (
                            <button
                                key={candidate.bvid}
                                type="button"
                                onClick={() => void pickCandidate(candidate.bvid, song)}
                                className={`flex w-full items-center gap-3 rounded-xl px-2.5 py-2 text-left transition-colors ${current ? 'bg-white/12' : 'hover:bg-white/7'}`}
                            >
                                <span className="h-[44px] w-[78px] shrink-0 overflow-hidden rounded-md bg-white/10">
                                    {candidate.cover
                                        ? <img src={candidate.cover} alt="" className="h-full w-full object-cover" loading="lazy" />
                                        : null}
                                </span>
                                <span className="min-w-0 flex-1">
                                    <span className="flex items-center gap-1.5">
                                        <span className="truncate text-[12.5px] text-white/90">{candidate.title}</span>
                                        {current && <span className="shrink-0 rounded bg-white/15 px-1.5 py-0.5 text-[10px] text-white/80">{t('videoBackground.pickCurrent')}</span>}
                                    </span>
                                    <span className="mt-0.5 flex items-center gap-2 text-[11px] text-white/45">
                                        <span className="truncate">{candidate.author || t('videoBackground.pickUnknownUploader')}</span>
                                        <span>{formatDuration(candidate.durationSec)}</span>
                                        {candidate.source && candidate.source !== BILI_SOURCE && (
                                            <span className="shrink-0 rounded bg-white/10 px-1.5 text-[10px]">
                                                {tabs.find(tab => tab.id === candidate.source)?.label || candidate.source}
                                            </span>
                                        )}
                                    </span>
                                </span>
                                <span className="shrink-0 text-right">
                                    <span className={`block text-[12px] tabular-nums ${candidate.nameHit ? 'text-white/80' : 'text-white/60'}`}>{candidate.score}</span>
                                    <span className="block text-[10px] text-white/35">{t('videoBackground.pickScore')}</span>
                                </span>
                            </button>
                        );
                    })}
                </div>
            </div>
        </div>
    );
};

export default MvCandidatePicker;
