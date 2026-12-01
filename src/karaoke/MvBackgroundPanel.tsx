import React from 'react';
import { useTranslation } from 'react-i18next';
import { selectDisplaySong, usePlaybackStore } from '../stores/usePlaybackStore';
import { useVideoBackgroundStore } from '../videoBackground/videoBackgroundStore';

// src/karaoke/MvBackgroundPanel.tsx
// K 歌里的「MV 背景」抽屉：直接读写内置功能的 store，不再经过模组的 CustomEvent 桥。
// 这里只放 K 歌时常用的几项；完整参数（缓存、清晰度、账号）在设置 → 视频背景。

const Switch: React.FC<{
    checked: boolean;
    onChange: (checked: boolean) => void;
    label: string;
}> = ({ checked, onChange, label }) => (
    <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={label}
        onClick={() => onChange(!checked)}
        className={`kstage-switch ${checked ? 'on' : ''}`}
    >
        <i aria-hidden />
    </button>
);

const MvBackgroundPanel: React.FC = () => {
    const { t } = useTranslation();
    const enabled = useVideoBackgroundStore(state => state.enabled);
    const setSetting = useVideoBackgroundStore(state => state.setSetting);
    const status = useVideoBackgroundStore(state => state.status);
    const offsetMs = useVideoBackgroundStore(state => state.offsetMs);
    const setPickerOpen = useVideoBackgroundStore(state => state.setPickerOpen);
    const resolveForSong = useVideoBackgroundStore(state => state.resolveForSong);
    const song = usePlaybackStore(selectDisplaySong);

    const hasVideo = status.phase === 'ready' && Boolean(status.url);
    const offsetText = `${offsetMs > 0 ? '+' : offsetMs < 0 ? '−' : ''}${Math.abs(offsetMs / 1000).toFixed(1)}s`;
    const blurPx = useVideoBackgroundStore(state => state.blurPx);

    return (
        <div className="kstage-drawer kstage-mv">
            <div className="kstage-drawer-head">
                <span>{t('karaoke.mvConfig')}</span>
                <span>{t('karaoke.mvHeadHint')}</span>
            </div>

            <div className="kstage-mv-row">
                <div className="kstage-mv-label">
                    <span>{t('karaoke.mvEnabled')}</span>
                    <span className="kstage-mv-hint">{t('karaoke.mvEnabledHint')}</span>
                </div>
                <Switch checked={enabled} onChange={next => setSetting('enabled', next)} label={t('karaoke.mvEnabled')} />
            </div>

            <div className="kstage-mv-info">
                {hasVideo
                    ? `${status.title || status.bvid}\n${status.bvid}`
                    : t('karaoke.mvNone')}
            </div>

            <div className="kstage-drawer-line">
                <button
                    className="kstage-fn-button"
                    style={{ flex: 1, height: 28, fontSize: 10.5, borderRadius: 8, border: '1px solid var(--ks-hair)', background: 'rgba(255,255,255,.04)', color: 'var(--ks-ink-2)', cursor: 'pointer' }}
                    onClick={() => void resolveForSong(song, { force: true, ignorePin: true })}
                    disabled={!enabled || !song}
                >
                    {t('karaoke.mvResearch')}
                </button>
                <button
                    className="kstage-fn-button"
                    style={{ flex: 1, height: 28, fontSize: 10.5, borderRadius: 8, border: '1px solid var(--ks-hair)', background: 'rgba(255,255,255,.04)', color: 'var(--ks-ink-2)', cursor: 'pointer' }}
                    onClick={() => setPickerOpen(true)}
                    disabled={!enabled}
                >
                    {t('karaoke.mvShuffle')}
                </button>
            </div>

            <div className="kstage-mv-row" style={{ marginTop: 10 }}>
                <span>{t('karaoke.mvBlur')}</span>
                <input
                    className="kstage-slider"
                    type="range"
                    min="0"
                    max="40"
                    step="1"
                    value={blurPx}
                    onChange={event => setSetting('blurPx', Number(event.target.value))}
                    disabled={!enabled}
                />
                <b style={{ width: 30, textAlign: 'right', color: 'var(--ks-ink-2)' }}>
                    {blurPx > 0 ? `${blurPx}` : t('karaoke.mvBlurOff')}
                </b>
            </div>

            <div className="kstage-mv-row" style={{ marginTop: 9 }}>
                <span>{t('karaoke.mvOffset')}</span>
                <div className="kstage-stepper">
                    <button onClick={() => setSetting('offsetMs', offsetMs - 100)} disabled={!hasVideo}>−</button>
                    <button
                        style={{ width: 46, fontVariantNumeric: 'tabular-nums' }}
                        title={t('karaoke.mvOffsetReset')}
                        onClick={() => setSetting('offsetMs', 0)}
                        disabled={!hasVideo}
                    >
                        {offsetText}
                    </button>
                    <button onClick={() => setSetting('offsetMs', offsetMs + 100)} disabled={!hasVideo}>+</button>
                </div>
            </div>
        </div>
    );
};

export default MvBackgroundPanel;
