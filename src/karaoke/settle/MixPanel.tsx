import React from 'react';
import { useTranslation } from 'react-i18next';

import type { Line } from '../../types';
import type { KaraokeReverb, KaraokeSegmentResult } from '../karaokeTake';
import type { LineOffset } from '../record/autoAlign';
import type { VocalDenoiseMode } from '../record/vocalDenoise';
import { lyricLinesOf } from '../pitch';
import { VOCAL_PRESETS } from '../presets';
import type { VocalPresetId } from '../presets/presetTypes';
import type { AlignNotice } from './alignNotice';
import LineScoreList from './LineScoreList';

// src/karaoke/settle/MixPanel.tsx
// 完成面板第二步：声伴对齐 / 智能修音 / 降噪 / 人声效果。全部是展示与回调，
// 真正重做两条轨（prepareStems）与导出仍留在 KaraokeStage —— 那里才拿得到 recorder 与 stems。

type Props = {
    lines: readonly Line[];
    /** 已录段落成绩：修音列表按它标记偏在哪儿。 */
    segments: readonly KaraokeSegmentResult[];
    repairLines: ReadonlySet<number>;
    onToggleRepair: (index: number) => void;
    /** 有成品两条轨才允许对齐 / 修音 / 降噪，否则只显示为待准备。 */
    stemsReady: boolean;
    rendering: boolean;

    delayMs: number;
    onDelayMs: (ms: number) => void;
    aligning: boolean;
    alignNotice: AlignNotice | null;
    alignOffsets: readonly LineOffset[];
    onAutoAlign: () => void;

    pitchCorrect: number;
    onPitchCorrect: (percent: number) => void;
    onApplyCorrection: () => void;
    correctLineCount: number;

    denoiseMode: VocalDenoiseMode;
    onDenoise: (mode: VocalDenoiseMode) => void;

    presetId: VocalPresetId;
    onPreset: (id: VocalPresetId) => void;
    reverb: KaraokeReverb;
    onReverb: (mode: KaraokeReverb) => void;
    smartGuideOn: boolean;
    onSmartGuide: () => void;
    vocalGain: number;
    backingGain: number;
    onVocalGain: (value: number) => void;
    onBackingGain: (value: number) => void;
};

/** 逐句偏移 →「句3 +18ms」，最多列三条；时间窗对回歌词行拿序号。 */
const offsetLabelsOf = (
    offsets: readonly LineOffset[],
    lines: readonly Line[],
    labelOf: (position: number) => string,
    positionOfLine: (index: number) => number,
): string[] => offsets.slice(0, 3).map((offset) => {
    const lineIndex = lines.findIndex(line => Math.abs(line.startTime - offset.fromSec) < 0.02);
    const ms = Math.round(offset.shiftSec * 1000);
    const label = lineIndex >= 0 ? labelOf(positionOfLine(lineIndex)) : `${offset.fromSec.toFixed(1)}s`;
    return `${label} ${ms > 0 ? '+' : ''}${ms}ms`;
});

const MixPanel: React.FC<Props> = ({
    lines, segments, repairLines, onToggleRepair, stemsReady, rendering,
    delayMs, onDelayMs, aligning, alignNotice, alignOffsets, onAutoAlign,
    pitchCorrect, onPitchCorrect, onApplyCorrection, correctLineCount,
    denoiseMode, onDenoise, presetId, onPreset, reverb, onReverb,
    smartGuideOn, onSmartGuide, vocalGain, backingGain, onVocalGain, onBackingGain,
}) => {
    const { t } = useTranslation();
    const preset = VOCAL_PRESETS.find(item => item.id === presetId) ?? VOCAL_PRESETS[0];
    const chain = preset.chain;
    // 行号：与逐句成绩列表同一套序号（只数正文歌词行）。
    const lyricRows = lyricLinesOf(lines);
    const positionOfLine = (index: number) => {
        const found = lyricRows.findIndex(row => row.index === index);
        return found >= 0 ? found + 1 : index + 1;
    };
    const offsetLabels = offsetLabelsOf(alignOffsets, lines, n => t('karaoke.offsetLine', { n }), positionOfLine);
    const busy = rendering || aligning;
    return (
        <>
            <section className="kstage-settle-card">
                <div className="kstage-settle-head-row">
                    <span className="ctitle">{t('karaoke.alignTitle')}</span>
                    <span className="cnote">{t('karaoke.alignHint')}</span>
                </div>
                <div className="kstage-settle-row">
                    <span className="lab">{t('karaoke.alignWhole')}</span>
                    <button className="kstage-settle-btn acc" disabled={!stemsReady || busy} onClick={onAutoAlign}>
                        {aligning ? t('karaoke.aligning') : t('karaoke.alignRun')}
                    </button>
                    <b className="mono">{delayMs > 0 ? `+${delayMs}` : delayMs} ms</b>
                    {alignNotice && (
                        <span className={`kstage-settle-note${alignNotice.kind === 'failed' ? ' bad' : ''}`}>
                            {alignNotice.kind === 'applied'
                                ? t('karaoke.alignApplied', { ms: alignNotice.ms, lines: alignNotice.lines })
                                : t('karaoke.alignFailed')}
                        </span>
                    )}
                </div>
                <div className="kstage-settle-row">
                    <span className="lab">{t('karaoke.alignManual')}</span>
                    <input
                        className="kstage-slider"
                        type="range"
                        min="-600"
                        max="600"
                        step="5"
                        value={delayMs}
                        disabled={!stemsReady}
                        onChange={event => onDelayMs(Number(event.target.value))}
                    />
                    <b className="mono">{delayMs} ms</b>
                    <span className="cnote">{t('karaoke.alignManualHint')}</span>
                </div>
                <div className="kstage-settle-row">
                    <span className="lab">{t('karaoke.alignPerLine')}</span>
                    <span className="mono">
                        {offsetLabels.length > 0 ? offsetLabels.join(' · ') : t('karaoke.alignUniform')}
                    </span>
                </div>
            </section>

            <section className="kstage-settle-card">
                <div className="kstage-settle-head-row">
                    <span className="ctitle">{t('karaoke.pitchCorrect')}</span>
                    <span className="cnote">{t('karaoke.pitchCorrectHint')}</span>
                </div>
                <div className="kstage-settle-row">
                    <span className="lab">{t('karaoke.correctStrength')}</span>
                    <input
                        className="kstage-slider"
                        type="range"
                        min="0"
                        max="100"
                        value={pitchCorrect}
                        onChange={event => onPitchCorrect(Number(event.target.value))}
                    />
                    <b className="mono">{pitchCorrect}%</b>
                    <button
                        className="kstage-settle-btn"
                        disabled={!stemsReady || rendering || pitchCorrect <= 0}
                        onClick={onApplyCorrection}
                    >{t('karaoke.applyCorrect')}</button>
                    <span className="cnote">{t('karaoke.correctAppliedCount', { lines: correctLineCount })}</span>
                </div>
                <div className="kstage-settle-row top">
                    <span className="lab">{t('karaoke.correctLines')}</span>
                    <LineScoreList
                        lines={lines}
                        segments={segments}
                        checked={repairLines}
                        onToggle={onToggleRepair}
                        maxHeight={148}
                        compact
                    />
                </div>
            </section>

            <section className="kstage-settle-card">
                <div className="kstage-settle-head-row">
                    <span className="ctitle">{t('karaoke.smartDenoise')}</span>
                    <span className="cnote">{t(`karaoke.denoiseNote_${denoiseMode}`)}</span>
                </div>
                <div className="kstage-settle-row">
                    <div className="kstage-seg">
                        {(['off', 'gate', 'rnnoise'] as const).map(mode => (
                            <button
                                key={mode}
                                className={denoiseMode === mode ? 'on' : ''}
                                disabled={rendering}
                                onClick={() => onDenoise(mode)}
                            >{t(`karaoke.denoise_${mode}`)}</button>
                        ))}
                    </div>
                </div>
            </section>

            <section className="kstage-settle-card">
                <div className="kstage-settle-head-row">
                    <span className="ctitle">{t('karaoke.vocalPreset')}</span>
                    <span className="cnote">{t('karaoke.presetSameChain')}</span>
                </div>
                <div className="kstage-settle-row">
                    <div className="kstage-chips">
                        {VOCAL_PRESETS.map(item => (
                            <button
                                key={item.id}
                                className={presetId === item.id ? 'on' : ''}
                                disabled={rendering}
                                title={t(`karaoke.preset_${item.id}`)}
                                onClick={() => onPreset(item.id)}
                            >{t(`karaoke.preset_${item.id}_short`)}</button>
                        ))}
                    </div>
                </div>
                <div className="kstage-settle-row">
                    <span className="lab">{t('karaoke.presetChain')}</span>
                    <span className="mono">
                        {t('karaoke.presetChainValues', {
                            hp: chain.highpassHz,
                            mud: chain.mud.gainDb,
                            presence: chain.presence.gainDb,
                            ratio: chain.compressor.ratio,
                            limit: chain.limiter.thresholdDb,
                        })}
                    </span>
                </div>
                <div className="kstage-settle-row">
                    <span className="lab">{t('karaoke.mixReverb')}</span>
                    <div className="kstage-seg">
                        {(['off', 'studio', 'hall'] as const).map(mode => (
                            <button
                                key={mode}
                                className={reverb === mode ? 'on' : ''}
                                onClick={() => onReverb(mode)}
                            >{t(`karaoke.reverb_${mode}`)}</button>
                        ))}
                    </div>
                    <span className="mono">
                        {t(`karaoke.reverb_${preset.reverb.mode}`)} ×{preset.reverb.wetScale.toFixed(2)}
                    </span>
                </div>
                <div className="kstage-settle-row">
                    <span className="lab">{t('karaoke.smartGuide')}</span>
                    <button
                        className={`kstage-switch${smartGuideOn ? ' on' : ''}`}
                        role="switch"
                        aria-checked={smartGuideOn}
                        onClick={onSmartGuide}
                    ><i /></button>
                    <span className="cnote">{t('karaoke.smartGuideHint')}</span>
                </div>
                <div className="kstage-settle-row">
                    <span className="lab">{t('karaoke.mixVocal')}</span>
                    <input
                        className="kstage-slider"
                        type="range"
                        min="0"
                        max="150"
                        value={Math.round(vocalGain * 100)}
                        onChange={event => onVocalGain(Number(event.target.value) / 100)}
                    />
                    <b className="mono">{Math.round(vocalGain * 100)}%</b>
                </div>
                <div className="kstage-settle-row">
                    <span className="lab">{t('karaoke.mixBacking')}</span>
                    <input
                        className="kstage-slider"
                        type="range"
                        min="0"
                        max="150"
                        value={Math.round(backingGain * 100)}
                        onChange={event => onBackingGain(Number(event.target.value) / 100)}
                    />
                    <b className="mono">{Math.round(backingGain * 100)}%</b>
                </div>
                <div className="kstage-settle-row">
                    <span className="lab">{t('karaoke.bus')}</span>
                    <span className="cnote">{t('karaoke.busHint')}</span>
                </div>
            </section>
        </>
    );
};

export default MixPanel;
