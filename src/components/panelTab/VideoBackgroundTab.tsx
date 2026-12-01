import React from 'react';
import { useTranslation } from 'react-i18next';
import { Film, ListVideo, QrCode, RefreshCw, Settings2 } from 'lucide-react';
import { Toggle } from '../modal/settings/kit';
import { openSettings } from '../../stores/useSettingsModalStore';
import { selectDisplaySong, usePlaybackStore } from '../../stores/usePlaybackStore';
import { useVideoBackgroundStore } from '../../videoBackground/videoBackgroundStore';
import PanelButton from './shell/PanelButton';
import PanelRow from './shell/PanelRow';
import { Segments } from './shell/Segments';
import { GroupLine } from './shell/GroupLine';

// src/components/panelTab/VideoBackgroundTab.tsx
// 播放页面板里的「视频背景」页：只放随时要改的几项（开关、形态、模糊、偏移、挑片、账号），
// 缓存与清晰度这类完整配置走同一页的设置弹窗（设置 → 视频背景）。

interface VideoBackgroundTabProps {
    onClosePanel?: () => void;
}

const VideoBackgroundTab: React.FC<VideoBackgroundTabProps> = ({ onClosePanel }) => {
    const { t } = useTranslation();
    const enabled = useVideoBackgroundStore(s => s.enabled);
    const mode = useVideoBackgroundStore(s => s.mode);
    const blurPx = useVideoBackgroundStore(s => s.blurPx);
    const offsetMs = useVideoBackgroundStore(s => s.offsetMs);
    const status = useVideoBackgroundStore(s => s.status);
    const account = useVideoBackgroundStore(s => s.account);
    const setSetting = useVideoBackgroundStore(s => s.setSetting);
    const setPickerOpen = useVideoBackgroundStore(s => s.setPickerOpen);
    const setLoginOpen = useVideoBackgroundStore(s => s.setLoginOpen);
    const resolveForSong = useVideoBackgroundStore(s => s.resolveForSong);
    const refreshAccount = useVideoBackgroundStore(s => s.refreshAccount);
    const song = usePlaybackStore(selectDisplaySong);

    React.useEffect(() => {
        void refreshAccount();
    }, [refreshAccount]);

    const offsetText = `${offsetMs > 0 ? '+' : offsetMs < 0 ? '−' : ''}${Math.abs(offsetMs / 1000).toFixed(1)}s`;

    return (
        <div className="flex flex-col">
            <PanelRow label={t('videoBackground.tabEnable')} hint={t('videoBackground.tabEnableHint')}>
                <Toggle checked={enabled} onChange={next => setSetting('enabled', next)} />
            </PanelRow>

            <PanelRow label={t('videoBackground.tabMode')}>
                <Segments
                    size="s"
                    value={mode}
                    options={[
                        { value: 'background', label: t('options.videoBackgroundModeBackground') },
                        { value: 'window', label: t('options.videoBackgroundModeWindow') },
                        { value: 'both', label: t('options.videoBackgroundModeBoth') },
                    ]}
                    onChange={next => setSetting('mode', next)}
                />
            </PanelRow>

            <GroupLine />

            <PanelRow label={t('videoBackground.tabBlur')} hint={blurPx > 0 ? `${blurPx}px` : t('options.videoBackgroundOff')}>
                <input
                    type="range"
                    min={0}
                    max={40}
                    step={1}
                    value={blurPx}
                    aria-label={t('videoBackground.tabBlur')}
                    onChange={event => setSetting('blurPx', Number(event.target.value))}
                    className="w-28"
                />
            </PanelRow>

            <PanelRow label={t('videoBackground.tabOffset')} hint={offsetText}>
                <input
                    type="range"
                    min={-5000}
                    max={5000}
                    step={100}
                    value={offsetMs}
                    aria-label={t('videoBackground.tabOffset')}
                    onChange={event => setSetting('offsetMs', Number(event.target.value))}
                    className="w-28"
                />
            </PanelRow>

            <GroupLine />

            <PanelRow
                label={t('videoBackground.tabCurrent')}
                hint={status.phase === 'ready'
                    ? `${status.title || status.bvid}${status.bvid ? ` · ${status.bvid}` : ''}`
                    : t('videoBackground.tabNoMv')}
            >
                <PanelButton icon={ListVideo} onClick={() => setPickerOpen(true)} disabled={!enabled}>
                    {t('videoBackground.tabPick')}
                </PanelButton>
                <PanelButton
                    icon={RefreshCw}
                    onClick={() => void resolveForSong(song, { force: true, ignorePin: true })}
                    disabled={!enabled || !song}
                >
                    {t('videoBackground.tabResearch')}
                </PanelButton>
            </PanelRow>

            <PanelRow
                label={t('videoBackground.tabAccount')}
                hint={account?.loggedIn ? (account.uname || t('videoBackground.loginAs', { name: '—' })) : t('options.videoBackgroundLoggedOut')}
            >
                <PanelButton icon={QrCode} onClick={() => setLoginOpen(true)}>
                    {t('videoBackground.tabLogin')}
                </PanelButton>
            </PanelRow>

            <PanelRow label={t('videoBackground.tabMore')} hint={t('videoBackground.tabMoreHint')}>
                <PanelButton
                    icon={Settings2}
                    onClick={() => {
                        openSettings('options', 'videoBackground');
                        onClosePanel?.();
                    }}
                >
                    {t('videoBackground.tabOpenSettings')}
                </PanelButton>
            </PanelRow>
        </div>
    );
};

export default VideoBackgroundTab;
