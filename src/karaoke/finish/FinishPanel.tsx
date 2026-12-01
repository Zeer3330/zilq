import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Check, ChevronLeft, Film, Mic2, Music2, Pause, Play, RotateCcw, Sparkles, X } from 'lucide-react';

import type { Line } from '../../types';
import type { KaraokeSegmentResult } from '../karaokeTake';
import type { VocalPresetId } from '../presets/presetTypes';
import type { VocalDenoiseMode } from '../record/vocalDenoise';
import { EQ_PRESETS, type EqPresetId } from './eqPresets';
import { VOCAL_PRESETS } from '../presets';
import { gradeOf } from '../scoring';
import { visibleLinesOf } from './visibleLines';
import { useScrollReveal } from './scrollReveal';

// src/karaoke/finish/FinishPanel.tsx
// 完成页：全屏两步（① 作品 = 成绩 + 成品试听 + 逐句 + 修音/混音；② 导出与保存）。
// 逐句成绩就是成品预览里的歌词：每句后面跟分数与「重唱」，点歌词跳到该句试听。
// 详细方案见 docs/karaoke-nav-ui-plan.md §H。

export type FinishStep = 1 | 2;
export type GuideMode = 'on' | 'smart' | 'off';
export type RetakeRange = { from: number; to: number };

type Props = {
    songName: string;
    artistName: string;
    /** 成品时长（已按演唱区间裁掉尾部）。 */
    durationSec: number;
    /** 原曲时长：重唱选段的结束边界要用它，不能用裁剪后的成品时长。 */
    songDurationSec: number;
    /** 成品在原曲时间轴上的起点：歌词行是原曲时间，试听位置是成品时间。 */
    clipStartSec: number;
    total: number;
    bestCombo: number;
    segments: readonly KaraokeSegmentResult[];
    lines: readonly Line[];
    accent: string;
    previewSrc: string | null;
    rendering: boolean;
    /** 逐句修音：取消勾选的行保留原唱法 */
    excludedLines: ReadonlySet<number>;
    onToggleRepair: (index: number) => void;
    correctStrength: number;
    onCorrectStrength: (value: number) => void;
    onApplyCorrect: () => void;
    guideMode: GuideMode;
    onCycleGuide: () => void;
    denoiseMode: VocalDenoiseMode;
    onDenoise: (mode: VocalDenoiseMode, strength: number) => void;
    denoiseStrength: number;
    presetId: VocalPresetId;
    onPreset: (id: VocalPresetId) => void;
    eqId: EqPresetId;
    onEq: (id: EqPresetId) => void;
    toneTilt: number;
    onToneTilt: (value: number) => void;
    vocalGain: number;
    backingGain: number;
    onVocalGain: (value: number) => void;
    onBackingGain: (value: number) => void;
    /** 声伴对齐的手动微调（ms）；拖动 350 ms 后由上层重做两轨 */
    delayMs: number;
    onDelay: (ms: number) => void;
    retakeRange: RetakeRange | null;
    onRetakeRange: (range: RetakeRange | null) => void;
    onStartRetake: (range: RetakeRange) => void;
    retaking: boolean;
    onClose: () => void;
    onRestart: () => void;
    onSave: () => void;
    saving: boolean;
    saved: boolean;
    saveNote: string | null;
    onExport: (format: 'wav' | 'flac' | 'mp3' | 'm4a') => void;
    onExportVocal: () => void;
    onExportMv: () => void;
    exporting: string | null;
    mvProgress: number;
    exportNote: string | null;
    hasVocal: boolean;
};

const clockOf = (sec: number): string => {
    if (!Number.isFinite(sec) || sec <= 0) return '00:00';
    const whole = Math.floor(sec);
    return `${String(Math.floor(whole / 60)).padStart(2, '0')}:${String(whole % 60).padStart(2, '0')}`;
};

const scoreTone = (score: number | null): string => {
    if (score === null) return 'rgba(255,255,255,.3)';
    if (score >= 80) return 'var(--kf-mint)';
    if (score >= 60) return 'var(--kf-amber)';
    return 'var(--kf-red)';
};

/** 预览里五维各一种颜色；与舞台雷达的轴顺序一致。 */
const DIM_COLORS = ['var(--kf-acc)', 'var(--kf-mint)', 'var(--kf-amber)', 'var(--kf-ice)', '#c4a7f7'] as const;

/** 音色滑杆读数：低沉 / 自然 / 明亮，0.5 是预设原样。 */
const toneLabelKey = (tilt: number): string => (
    tilt < 0.34 ? 'karaoke.finishToneLow' : tilt > 0.66 ? 'karaoke.finishToneHigh' : 'karaoke.finishToneMid'
);

/** 拖开始/结束线时用：指针所在的歌词行。 */
const rowIndexAt = (x: number, y: number): number | null => {
    const row = document.elementFromPoint(x, y)?.closest('[data-kf-row]') as HTMLElement | null;
    if (!row) return null;
    const value = Number(row.dataset.kfRow);
    return Number.isFinite(value) ? value : null;
};

const FinishPanel: React.FC<Props> = (props) => {
    const { t } = useTranslation();
    /** 跟随当前句的自动滚动不算「用户在滚」，不点亮滚动条。 */
    const markProgrammaticScroll = useScrollReveal();
    const [step, setStep] = useState<FinishStep>(1);
    const [sheet, setSheet] = useState<'denoise' | 'eq' | null>(null);
    const [repairMode, setRepairMode] = useState(false);
    const [pickOpen, setPickOpen] = useState(false);
    const [pick, setPick] = useState<RetakeRange | null>(null);
    const dragKindRef = useRef<'from' | 'to' | null>(null);
    const listRef = useRef<HTMLDivElement | null>(null);
    const audioRef = useRef<HTMLAudioElement | null>(null);
    const [playing, setPlaying] = useState(false);
    /** 换 src 会让 audio 元素重新加载并停住；记住是不是用户主动在播，加载完接回去。 */
    const shouldPlayRef = useRef(false);
    const [position, setPosition] = useState(0);
    const [length, setLength] = useState(props.durationSec);

    const scoreOf = useMemo(() => {
        const map = new Map<number, KaraokeSegmentResult>();
        props.segments.forEach(segment => map.set(segment.index, segment));
        return map;
    }, [props.segments]);

    /** 五维是整首的平均：重唱过的句子按最后一条算。 */
    const dims = useMemo(() => {
        const latest = new Map<number, KaraokeSegmentResult>();
        props.segments.forEach(segment => latest.set(segment.index, segment));
        const list = [...latest.values()];
        const average = (pick: (segment: KaraokeSegmentResult) => number): number => (
            list.length ? Math.round((list.reduce((sum, segment) => sum + pick(segment), 0) / list.length) * 100) : 0
        );
        return [
            [t('karaoke.pitch'), average(segment => segment.pitch ?? 0), DIM_COLORS[0]],
            [t('karaoke.rhythm'), average(segment => segment.rhythm ?? 0), DIM_COLORS[1]],
            [t('karaoke.completeness'), average(segment => segment.completeness ?? 0), DIM_COLORS[2]],
            [t('karaoke.breath'), average(segment => segment.breath ?? 0), DIM_COLORS[3]],
            [t('karaoke.technique'), average(segment => segment.technique ?? 0), DIM_COLORS[4]],
        ] as const;
    }, [props.segments, t]);

    /**
     * 只显示成品对应的那一段歌词：从开始录制到点完成，按原曲时间取区间。
     * 不能只按「有成绩的句子」过滤——唱了但没打上分的句子也在这段里，应该照常列出来（显示「未唱」）。
     */
    const visibleIndices = useMemo(
        () => visibleLinesOf(props.lines, props.clipStartSec, props.clipStartSec + props.durationSec),
        [props.lines, props.clipStartSec, props.durationSec],
    );

    /** 平均句分：与逐句分数同一口径（重唱过的句子按最后一条算）。 */
    const averageScore = useMemo(() => {
        const latest = new Map<number, KaraokeSegmentResult>();
        props.segments.forEach(segment => latest.set(segment.index, segment));
        const list = [...latest.values()];
        return list.length ? list.reduce((sum, segment) => sum + segment.score, 0) / list.length : 0;
    }, [props.segments]);

    const currentLine = useMemo(() => {
        // position 是成品里的时间；歌词行记的是原曲时间，先加回裁剪起点再比。
        const songTime = position + props.clipStartSec;
        let index = -1;
        props.lines.forEach((line, at) => {
            if (songTime >= line.startTime - 0.05) index = at;
        });
        return index;
    }, [props.lines, position, props.clipStartSec]);

    useEffect(() => {
        if (!listRef.current) return;
        const row = listRef.current.querySelector(`[data-kf-row="${currentLine}"]`);
        if (!row) return;
        markProgrammaticScroll();
        row.scrollIntoView({ block: 'nearest' });
    }, [currentLine, markProgrammaticScroll]);

    // 换成品（修音/降噪/音量重混）会换 src：浏览器重新加载时播放会停，
    // 等元数据就绪把进度接回去并继续播，不然一开修音就听见一瞬间的空档。
    useEffect(() => {
        const audio = audioRef.current;
        if (!audio || !props.previewSrc) return;
        const resume = shouldPlayRef.current;
        const next = Math.min(position, Math.max(0, length - 0.05));
        const restore = () => {
            audio.currentTime = next;
            if (resume) void audio.play().catch(() => { shouldPlayRef.current = false; });
        };
        if (audio.readyState >= HTMLMediaElement.HAVE_METADATA) restore();
        else {
            const ready = () => { audio.removeEventListener('loadedmetadata', ready); restore(); };
            audio.addEventListener('loadedmetadata', ready);
            return () => audio.removeEventListener('loadedmetadata', ready);
        }
    }, [props.previewSrc]);

    const togglePlay = () => {
        const audio = audioRef.current;
        if (!audio || !props.previewSrc) return;
        if (audio.paused) {
            shouldPlayRef.current = true;
            void audio.play().catch(() => { shouldPlayRef.current = false; });
        } else {
            shouldPlayRef.current = false;
            audio.pause();
        }
    };

    const seekTo = (seconds: number) => {
        const audio = audioRef.current;
        if (!audio) return;
        audio.currentTime = Math.max(0, Math.min(seconds, Math.max(0, length - 0.05)));
        setPosition(audio.currentTime);
    };

    const openPick = (fromLine: number) => {
        const from = Math.max(0, Math.min(fromLine, props.lines.length - 1));
        const range = { from, to: Math.min(props.lines.length - 1, from + 3) };
        setPick(range);
        props.onRetakeRange(range);
        setPickOpen(true);
        setRepairMode(false);
        setSheet(null);
    };

    /** 拖开始/结束线：拖到哪一行落哪一行，靠近边缘自动滚。 */
    const onMarkerDown = (kind: 'from' | 'to') => (event: React.PointerEvent) => {
        event.preventDefault();
        dragKindRef.current = kind;
        const move = (moveEvent: PointerEvent) => {
            const range = pick;
            if (!range || !dragKindRef.current) return;
            const list = listRef.current;
            if (list) {
                const rect = list.getBoundingClientRect();
                if (moveEvent.clientY < rect.top + 56) list.scrollTop -= 14;
                else if (moveEvent.clientY > rect.bottom - 56) list.scrollTop += 14;
            }
            const index = rowIndexAt(moveEvent.clientX, moveEvent.clientY);
            if (index === null) return;
            const next = dragKindRef.current === 'from'
                ? { from: Math.min(index, range.to), to: range.to }
                : { from: range.from, to: Math.max(index, range.from) };
            setPick(next);
            props.onRetakeRange(next);
        };
        const up = () => {
            dragKindRef.current = null;
            window.removeEventListener('pointermove', move);
        };
        window.addEventListener('pointermove', move);
        window.addEventListener('pointerup', up, { once: true });
    };

    const retakeTimes = (range: RetakeRange) => {
        const start = Math.max(0, (props.lines[range.from]?.startTime ?? 0) - 3);
        const next = props.lines[range.to + 1];
        const end = next ? next.startTime : props.songDurationSec;
        return { start, end };
    };

    const renderTools = () => (
        <div className="kf-tools">
            <button className={`kf-tool${props.denoiseMode !== 'off' ? ' on' : ''}`} onClick={() => setSheet('denoise')}>
                <span className="ico">≋</span>
                <span className="lab">{t('karaoke.denoise')}</span>
                <span className="sub">{t(`karaoke.denoise_${props.denoiseMode}`)}</span>
            </button>
            <button className={`kf-tool${props.eqId !== 'flat' || Math.abs(props.toneTilt - 0.5) > 0.01 ? ' on' : ''}`} onClick={() => setSheet('eq')}>
                <span className="ico">〰</span>
                <span className="lab">{t('karaoke.finishEq')}</span>
                <span className="sub">{props.eqId === 'flat' ? t('karaoke.finishEqSub') : t(`karaoke.eq_${props.eqId}`)}</span>
            </button>
            <button className="kf-tool" onClick={() => openPick(currentLine >= 0 ? currentLine : 0)}>
                <span className="ico"><RotateCcw size={15} /></span>
                <span className="lab">{t('karaoke.finishRetake')}</span>
                <span className="sub">{t('karaoke.finishRetakeSub')}</span>
            </button>
            <button className={`kf-tool${props.guideMode !== 'off' ? ' on' : ''}`} onClick={props.onCycleGuide}>
                <span className="ico">{props.guideMode === 'smart' ? <Sparkles size={15} /> : <Mic2 size={15} />}</span>
                <span className="lab">{t('karaoke.original')}</span>
                <span className="sub">
                    {props.guideMode === 'on' ? t('karaoke.on') : props.guideMode === 'smart' ? t('karaoke.smartGuide') : t('karaoke.off')}
                </span>
            </button>
            <button className="kf-tool" onClick={() => {
                document.querySelector('.kf-presets')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
            }}>
                <span className="ico">✦</span>
                <span className="lab">{t('karaoke.preset')}</span>
                <span className="sub">{props.presetId ? t(`karaoke.preset_${props.presetId}`) : ''}</span>
            </button>
        </div>
    );

    const renderLyrics = () => (
        <div className="kf-lyrics" ref={listRef}>
            {visibleIndices.length === 0 && <p className="kf-empty">{t('karaoke.finishNoLines')}</p>}
            {visibleIndices.map(index => {
                const line = props.lines[index];
                const segment = scoreOf.get(index);
                const score = segment ? Math.round(segment.score) : null;
                const inRange = pick && index >= pick.from && index <= pick.to;
                const excluded = props.excludedLines.has(index);
                const classes = ['kf-row'];
                if (index === currentLine) classes.push('cur');
                else if (index < currentLine) classes.push('done');
                if (repairMode && excluded) classes.push('off');
                if (inRange) classes.push('sel');
                if (props.retaking && inRange) classes.push('rec');
                // 逐句标签与旧结算共用同一套判定，预览里跟着句子一起看。
                const tags: Array<{ text: string; bad?: boolean }> = [];
                if (!segment) {
                    tags.push({ text: t('karaoke.lineNotSung'), bad: true });
                } else {
                    if ((segment.completeness ?? 1) < 0.6) tags.push({ text: t('karaoke.lineTagMissed'), bad: true });
                    if (segment.pitch < 0.6) tags.push({ text: t('karaoke.lineTagPitchLow'), bad: true });
                    else if (segment.pitch >= 0.82) tags.push({ text: t('karaoke.lineTagSteady') });
                    if (segment.rhythm < 0.6) tags.push({ text: t('karaoke.lineTagRhythmLate'), bad: true });
                }
                return (
                    <div
                        key={index}
                        data-kf-row={index}
                        className={classes.join(' ')}
                        onClick={() => {
                            if (repairMode) { props.onToggleRepair(index); return; }
                            seekTo(line.startTime - props.clipStartSec);
                        }}
                    >
                        <span className="chkw">
                            {repairMode && (
                                <input
                                    type="checkbox"
                                    checked={!excluded}
                                    onChange={() => props.onToggleRepair(index)}
                                    onClick={event => event.stopPropagation()}
                                />
                            )}
                        </span>
                        <span className="no">{index + 1}</span>
                        <span className="txt">{line.fullText}</span>
                        <span className="tags">
                            {tags.map(tag => <span key={tag.text} className={`kf-tag${tag.bad ? ' bad' : ''}`}>{tag.text}</span>)}
                        </span>
                        <span className="sc" style={{ color: scoreTone(score) }}>{score === null ? '–' : score}</span>
                        <button
                            className="rk"
                            onClick={(event) => { event.stopPropagation(); openPick(index); }}
                        >{t('karaoke.finishRetake')}</button>
                    </div>
                );
            })}
        </div>
    );

    const renderPickScreen = () => {
        if (!pickOpen || !pick) return null;
        const { start, end } = retakeTimes(pick);
        return (
            <div className="kf-pick">
                <header className="kf-pick-top">
                    <button className="kf-pick-back" onClick={() => { setPickOpen(false); props.onRetakeRange(null); setPick(null); }}>
                        <ChevronLeft size={16} />
                    </button>
                    <b>{t('karaoke.finishPickTitle')}</b>
                    <span />
                </header>
                <p className="kf-pick-sub">{t('karaoke.finishPickSub')}</p>
                <div className="kf-pick-list" ref={listRef}>
                    {props.lines.map((line, index) => {
                        const segment = scoreOf.get(index);
                        const score = segment ? Math.round(segment.score) : 0;
                        const classes = ['kf-prow'];
                        if (index >= pick.from && index <= pick.to) classes.push('sel');
                        if (index === pick.from) classes.push('first');
                        if (index === pick.to) classes.push('last');
                        return (
                            <div
                                key={index}
                                data-kf-row={index}
                                className={classes.join(' ')}
                                onClick={() => {
                                    if (index <= pick.from) {
                                        const next = { from: index, to: pick.to };
                                        setPick(next); props.onRetakeRange(next);
                                    } else if (index >= pick.to) {
                                        const next = { from: pick.from, to: index };
                                        setPick(next); props.onRetakeRange(next);
                                    } else {
                                        const closerStart = index - pick.from <= pick.to - index;
                                        const next = closerStart ? { from: index, to: pick.to } : { from: pick.from, to: index };
                                        setPick(next); props.onRetakeRange(next);
                                    }
                                }}
                            >
                                {index === pick.from && (
                                    <span className="kf-mk start" onPointerDown={onMarkerDown('from')}>
                                        <em>{t('karaoke.finishPickStart')}</em><b /><i />
                                    </span>
                                )}
                                {index === pick.to && (
                                    <span className="kf-mk end" onPointerDown={onMarkerDown('to')}>
                                        <i /><b /><em>{t('karaoke.finishPickEnd')}</em>
                                    </span>
                                )}
                                <span className="psc">{score}</span>
                                <span className="ptxt">{line.fullText}</span>
                            </div>
                        );
                    })}
                </div>
                <footer className="kf-pick-foot">
                    <div className="kf-pick-sum">
                        {t('karaoke.finishRange')} <b>{clockOf(start)} – {clockOf(end)}</b>
                        {' · '}{t('karaoke.finishLinesCount', { count: pick.to - pick.from + 1 })}
                        {' · '}{t('karaoke.finishDuration')} <b>{Math.round(end - start)} s</b>
                    </div>
                    <button className="kf-go" disabled={props.retaking} onClick={() => {
                        setPickOpen(false);
                        props.onStartRetake(pick);
                    }}>{props.retaking ? t('karaoke.finishRetaking') : t('karaoke.finishStartRetake')}</button>
                </footer>
            </div>
        );
    };

    const renderSheet = () => {
        if (!sheet) return null;
        const close = () => setSheet(null);
        return (
            <>
                <div className="kf-scrim" onClick={close} />
                <div className="kf-sheet">
                    <div className="kf-sheet-head">
                        <b>{sheet === 'denoise' ? t('karaoke.denoise') : t('karaoke.finishEq')}</b>
                        <button className="x" onClick={close}><X size={14} /></button>
                    </div>
                    {sheet === 'denoise' ? (
                        <>
                            <div className="kf-tiers">
                                <button className={`kf-tier${props.denoiseMode === 'off' ? ' on' : ''}`} onClick={() => { props.onDenoise('off', 1); close(); }}>
                                    <b>{t('karaoke.denoise_off')}</b>
                                    <small>{t('karaoke.denoiseNote_off')}</small>
                                </button>
                                <button className={`kf-tier${props.denoiseMode === 'gate' ? ' on' : ''}`} onClick={() => { props.onDenoise('gate', 1); close(); }}>
                                    <b>{t('karaoke.denoise_gate')}</b>
                                    <small>{t('karaoke.denoiseNote_gate')}</small>
                                </button>
                                <button
                                    className={`kf-tier${props.denoiseMode === 'rnnoise' && props.denoiseStrength < 0.99 ? ' on' : ''}`}
                                    onClick={() => { props.onDenoise('rnnoise', 0.6); close(); }}
                                >
                                    <b>{t('karaoke.finishDenoiseMid')}</b>
                                    <small>{t('karaoke.finishDenoiseMidHint')}</small>
                                </button>
                                <button
                                    className={`kf-tier${props.denoiseMode === 'rnnoise' && props.denoiseStrength >= 0.99 ? ' on' : ''}`}
                                    onClick={() => { props.onDenoise('rnnoise', 1); close(); }}
                                >
                                    <b>{t('karaoke.finishDenoiseHigh')}</b>
                                    <small>{t('karaoke.finishDenoiseHighHint')}</small>
                                </button>
                            </div>
                            <p className="kf-hint">{t('karaoke.finishDenoiseHint')}</p>
                        </>
                    ) : (
                        <>
                            <div className="kf-field">
                                <span className="lab">{t('karaoke.finishMove')}</span>
                                <input
                                    type="range" min={-600} max={600} step={10}
                                    value={props.delayMs}
                                    onChange={event => props.onDelay(Number(event.target.value))}
                                />
                                <b>{props.delayMs} ms</b>
                            </div>
                            <p className="kf-hint">{t('karaoke.finishMoveHint')}</p>
                            <div className="kf-field">
                                <span className="lab">{t('karaoke.finishLineRepair')}</span>
                                <button
                                    className={`kf-switch${repairMode ? ' on' : ''}`}
                                    onClick={() => { setSheet(null); setRepairMode(true); }}
                                    aria-pressed={repairMode}
                                ><i /></button>
                            </div>
                            <p className="kf-hint">{t('karaoke.finishLineRepairHint')}</p>
                            <div className="kf-field">
                                <span className="lab">{t('karaoke.correctStrength')}</span>
                                <input
                                    type="range" min={0} max={100} value={props.correctStrength}
                                    onChange={event => props.onCorrectStrength(Number(event.target.value))}
                                />
                                <b>{props.correctStrength}%</b>
                            </div>
                            <p className="kf-hint">{t('karaoke.finishTimbreHint')}</p>
                            <div className="kf-field">
                                <span className="lab">{t('karaoke.finishEqPreset')}</span>
                            </div>
                            <div className="kf-eq-grid">
                                {EQ_PRESETS.map(preset => (
                                    <button
                                        key={preset.id}
                                        className={`kf-eq-chip${props.eqId === preset.id ? ' on' : ''}`}
                                        onClick={() => props.onEq(preset.id)}
                                    >{t(`karaoke.eq_${preset.id}`)}</button>
                                ))}
                            </div>
                            <div className="kf-field">
                                <span className="lab">{t('karaoke.finishTone')}</span>
                                <input
                                    type="range" min={0} max={1} step={0.02} value={props.toneTilt}
                                    onChange={event => props.onToneTilt(Number(event.target.value))}
                                />
                                <b>{t(toneLabelKey(props.toneTilt))}</b>
                            </div>
                            <p className="kf-hint">{t('karaoke.finishToneHint')}</p>
                            <div className="kf-sheet-actions">
                                <button className="kf-btn" onClick={close}>{t('karaoke.back')}</button>
                                <button className="kf-btn primary" disabled={props.rendering} onClick={() => { props.onApplyCorrect(); close(); }}>
                                    {props.rendering ? t('karaoke.mixRendering') : t('karaoke.finishApplyCorrect')}
                                </button>
                            </div>
                        </>
                    )}
                </div>
            </>
        );
    };

    const renderWork = () => (
        <>
            <section className="kf-preview">
                <div className="kf-pbar">
                    <button className="kf-play" onClick={togglePlay} disabled={!props.previewSrc}>
                        {playing ? <Pause size={13} /> : <Play size={13} />}
                    </button>
                    <div className="kf-time">
                        <span>{clockOf(position)}</span>
                        <input
                            className="kf-seek" type="range" min={0} max={Math.max(0.1, length)} step={0.05}
                            value={Math.min(position, length)}
                            disabled={!props.previewSrc}
                            onChange={event => seekTo(Number(event.target.value))}
                        />
                        <span>{clockOf(length)}</span>
                    </div>
                    <span className="kf-badge">{props.rendering ? t('karaoke.previewRendering') : t('karaoke.finishBadge')}</span>
                    <button className="kf-link" onClick={props.onApplyCorrect} disabled={props.rendering}>
                        {t('karaoke.finishRemix')}
                    </button>
                </div>
                {renderLyrics()}
                <div className={`kf-hintbar${repairMode ? ' repair' : ''}`}>
                    {repairMode ? (
                        <>
                            <b>{t('karaoke.finishRepairRange')}</b>
                            <span>{t('karaoke.finishRepairPicked', { count: props.lines.length - props.excludedLines.size })}</span>
                            <button className="kf-link" onClick={() => props.lines.forEach((_, index) => { if (props.excludedLines.has(index)) props.onToggleRepair(index); })}>
                                {t('karaoke.finishSelectAll')}
                            </button>
                            <button className="kf-link" onClick={() => props.lines.forEach((_, index) => { if (!props.excludedLines.has(index)) props.onToggleRepair(index); })}>
                                {t('karaoke.finishClearAll')}
                            </button>
                            <button className="kf-btn tiny" onClick={() => setRepairMode(false)}>{t('karaoke.finishDoneEdit')}</button>
                        </>
                    ) : (
                        <span>{t('karaoke.finishHint')}</span>
                    )}
                </div>
                <audio
                    ref={audioRef}
                    src={props.previewSrc ?? undefined}
                    preload="auto"
                    onPlay={() => setPlaying(true)}
                    onPause={() => setPlaying(false)}
                    onEnded={() => { shouldPlayRef.current = false; setPlaying(false); }}
                    onTimeUpdate={event => setPosition(event.currentTarget.currentTime)}
                    onLoadedMetadata={(event) => {
                        const audio = event.currentTarget;
                        const value = Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : props.durationSec;
                        setLength(value);
                    }}
                />
            </section>
            {renderTools()}
            <div className="kf-mix">
                <section className="kf-block">
                    <div className="kf-block-head"><b>{t('karaoke.preset')}</b><span>{t('karaoke.presetHint')}</span></div>
                    <div className="kf-presets">
                        {VOCAL_PRESETS.map(preset => (
                            <button
                                key={preset.id}
                                className={`kf-preset${props.presetId === preset.id ? ' on' : ''}`}
                                onClick={() => props.onPreset(preset.id)}
                            >
                                <b>{t(`karaoke.preset_${preset.id}`)}</b>
                            </button>
                        ))}
                    </div>
                </section>
                <section className="kf-block">
                    <div className="kf-block-head"><b>{t('karaoke.finishVolumesMix')}</b><span>{t('karaoke.finishVolumesHint')}</span></div>
                    <div className="kf-vols">
                        <label className="kf-vol">
                            {t('karaoke.finishVocal')}
                            <input type="range" min={0} max={1.5} step={0.02} value={props.vocalGain} onChange={event => props.onVocalGain(Number(event.target.value))} />
                            <b>{Math.round(props.vocalGain * 100)}%</b>
                        </label>
                        <label className="kf-vol">
                            {t('karaoke.accompaniment')}
                            <input type="range" min={0} max={1.5} step={0.02} value={props.backingGain} onChange={event => props.onBackingGain(Number(event.target.value))} />
                            <b>{Math.round(props.backingGain * 100)}%</b>
                        </label>
                        <label className="kf-vol">
                            {t('karaoke.correctStrength')}
                            <input
                                type="range" min={0} max={100} value={props.correctStrength}
                                onChange={event => props.onCorrectStrength(Number(event.target.value))}
                                onPointerUp={props.onApplyCorrect}
                                onKeyUp={event => {
                                    if (['ArrowLeft', 'ArrowRight', 'Home', 'End', 'PageUp', 'PageDown'].includes(event.key)) props.onApplyCorrect();
                                }}
                            />
                            <b>{props.correctStrength}%</b>
                        </label>
                    </div>
                </section>
            </div>
        </>
    );

    const renderExport = () => (
        <div className="kf-export">
            <div className="kf-export-head">
                <b>{t('karaoke.finishExportHead', { total: Math.round(props.total), duration: clockOf(props.durationSec) })}</b>
                <span>{t('karaoke.finishExportHint')}</span>
            </div>
            <div className="kf-egrid">
                {([['wav', 'karaoke.exportWavDesc'], ['flac', 'karaoke.exportFlacDesc'], ['mp3', 'karaoke.exportMp3Desc'], ['m4a', 'karaoke.exportM4aDesc']] as const).map(([format, desc]) => (
                    <button key={format} className="kf-ecard" disabled={!props.previewSrc || Boolean(props.exporting)} onClick={() => props.onExport(format)}>
                        <b>{format.toUpperCase()}</b>
                        <span>{t(desc)}</span>
                    </button>
                ))}
                <button className="kf-ecard" disabled={!props.hasVocal || Boolean(props.exporting)} onClick={props.onExportVocal}>
                    <b>{t('karaoke.exportVocal')}</b>
                    <span>{t('karaoke.exportVocalDesc')}</span>
                </button>
                <button className="kf-ecard" disabled={!props.previewSrc || Boolean(props.exporting)} onClick={props.onExportMv}>
                    <b>{t('karaoke.exportMv')}</b>
                    <span>{props.mvProgress > 0 && props.mvProgress < 1
                        ? t('karaoke.finishMvProgress', { percent: Math.round(props.mvProgress * 100) })
                        : t('karaoke.exportMvDesc')}</span>
                </button>
            </div>
            {props.exporting && <div className="kf-progress"><i style={{ width: `${Math.round(props.mvProgress * 100)}%` }} /></div>}
            {props.exportNote && <p className="kf-hint">{props.exportNote}</p>}
            <div className="kf-savecard">
                <div>
                    <div className="t">{t('karaoke.finishSaveTitle')}</div>
                    <div className="n">{t('karaoke.finishSaveHint')}</div>
                </div>
                <button className="kf-btn" disabled={!props.previewSrc || props.saving || props.saved} onClick={props.onSave}>
                    {props.saving ? t('karaoke.saving') : props.saved ? t('karaoke.saved') : t('karaoke.saveWork')}
                </button>
            </div>
            {props.saveNote && <p className="kf-hint bad">{props.saveNote}</p>}
        </div>
    );

    return (
        <div className="kfinish" onClick={() => { if (repairMode) setRepairMode(false); }}>
            <header className="kf-bar">
                <button className="kf-close" onClick={props.onClose} title={t('karaoke.finishClose')}>
                    <X size={14} />
                </button>
                <div className="kf-song">
                    <b>{props.songName}</b>
                    <span>{props.artistName} · {clockOf(props.durationSec)}</span>
                </div>
                <div className="kf-steps">
                    <button className={step === 1 ? 'on' : ''} onClick={() => setStep(1)}>① {t('karaoke.finishWork')}</button>
                    <button className={step === 2 ? 'on' : ''} onClick={() => setStep(2)}>② {t('karaoke.finishExport')}</button>
                </div>
            </header>

            <section className="kf-score">
                <div className="kf-total">
                    <b>{Math.round(props.total)}</b><i>{t('karaoke.totalScore')}</i>
                    {props.total > 0 && <span className="kf-grade">{gradeOf(props.total)}</span>}
                </div>
                <div className="kf-dims">
                    {dims.map(([label, value, color]) => (
                        <div className="kf-dim" key={label}>
                            <div className="kf-dim-top"><span>{label}</span><b>{value}</b></div>
                            <div className="kf-dim-bar"><i style={{ width: `${value}%`, background: color }} /></div>
                        </div>
                    ))}
                </div>
                <div className="kf-stats">
                    <span>{t('karaoke.finishBestCombo')} <b>{props.bestCombo}</b></span>
                    <span>{t('karaoke.finishLineCount')} <b>{props.segments.length}</b></span>
                    <span>{t('karaoke.averageSegment')} <b>{averageScore.toFixed(1)}</b></span>
                </div>
            </section>

            {step === 1 ? renderWork() : renderExport()}

            <footer className="kf-actions">
                <button className="kf-btn ghost" onClick={props.onRestart}><RotateCcw size={13} />{t('karaoke.again')}</button>
                <span className="spacer" />
                {props.retaking && <span className="kf-rec">{t('karaoke.finishRetaking')}</span>}
                <button className="kf-btn" onClick={props.onExportMv} disabled={!props.previewSrc || Boolean(props.exporting)}>
                    <Film size={13} />{t('karaoke.mvConfig')}
                </button>
                <button className="kf-btn" onClick={props.onSave} disabled={!props.previewSrc || props.saving || props.saved}>
                    <Music2 size={13} />{props.saved ? t('karaoke.saved') : t('karaoke.saveWork')}
                </button>
                {step === 1 ? (
                    <button className="kf-btn primary" onClick={() => setStep(2)}>
                        <Check size={13} />{t('karaoke.finishExport')}
                    </button>
                ) : (
                    <button className="kf-btn primary" onClick={props.onClose}><Check size={13} />{t('karaoke.done')}</button>
                )}
            </footer>

            {renderSheet()}
            {renderPickScreen()}
        </div>
    );
};

export default FinishPanel;
