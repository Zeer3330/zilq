import React, { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useShallow } from 'zustand/react/shallow';
import { Button, Group, Row, Segmented, Select, Slider, Status, TextField, Toggle, option, type SettingsGroupDef, type SettingsOptionDef } from '../kit';
import { songKeyOf, useVideoBackgroundStore } from '../../../../videoBackground/videoBackgroundStore';
import { selectDisplaySong, usePlaybackStore } from '../../../../stores/usePlaybackStore';
import { cacheSpecOf } from '../../../../videoBackground/videoBackgroundSettings';
import { useSettingsPage } from './settingsPageContext';

// src/components/modal/settings/pages/VideoBackgroundPage.tsx
// 「视频背景」页：B 站 MV 铺在播放页歌词后面。左边是画面（开关、填充、不透明度、模糊、音画偏移、
// 清晰度），右边是挑片与本地缓存。设置值归 videoBackgroundStore，缓存统计与清理直接问主进程。

const PLAYBACK: SettingsGroupDef = { id: 'videoBackgroundPlayback', titleKey: 'options.videoBackgroundHeadingPlayback' };
const CACHE: SettingsGroupDef = { id: 'videoBackgroundCache', titleKey: 'options.videoBackgroundHeadingCache' };
const ACCOUNT: SettingsGroupDef = { id: 'videoBackgroundAccount', titleKey: 'options.videoBackgroundHeadingAccount' };

const O = {
    enable: option(PLAYBACK, 'videoBackgroundEnable', 'options.videoBackgroundEnable'),
    mode: option(PLAYBACK, 'videoBackgroundMode', 'options.videoBackgroundMode'),
    size: option(PLAYBACK, 'videoBackgroundSize', 'options.videoBackgroundSize'),
    fit: option(PLAYBACK, 'videoBackgroundFit', 'options.videoBackgroundFit'),
    opacity: option(PLAYBACK, 'videoBackgroundOpacity', 'options.videoBackgroundOpacity'),
    blur: option(PLAYBACK, 'videoBackgroundBlur', 'options.videoBackgroundBlur'),
    offset: option(PLAYBACK, 'videoBackgroundOffset', 'options.videoBackgroundOffset'),
    quality: option(PLAYBACK, 'videoBackgroundQuality', 'options.videoBackgroundQuality'),
    ignoreCase: option(CACHE, 'videoBackgroundIgnoreCase', 'options.videoBackgroundIgnoreCase'),
    cacheMode: option(CACHE, 'videoBackgroundCacheMode', 'options.videoBackgroundCacheMode'),
    preferLocal: option(CACHE, 'videoBackgroundPreferLocal', 'options.videoBackgroundPreferLocal'),
    cacheLimit: option(CACHE, 'videoBackgroundCacheLimit', 'options.videoBackgroundCacheLimit'),
    cacheDir: option(CACHE, 'videoBackgroundCacheDir', 'options.videoBackgroundCacheDir'),
    cacheDirPath: option(CACHE, 'videoBackgroundCacheDirPath', 'options.videoBackgroundCacheDirPath'),
    cacheManage: option(CACHE, 'videoBackgroundCacheManage', 'options.videoBackgroundCacheManage'),
    account: option(ACCOUNT, 'videoBackgroundAccount', 'options.videoBackgroundAccount'),
};

export const OPTIONS: SettingsOptionDef[] = Object.values(O);

type CacheStats = { ok: boolean; count: number; bytes: number; dir: string; error?: string };

const formatBytes = (bytes: number) => {
    if (!Number.isFinite(bytes) || bytes <= 0) return '0 MB';
    const mb = bytes / (1024 * 1024);
    return mb >= 1024 ? `${(mb / 1024).toFixed(1)} GB` : `${mb.toFixed(mb >= 100 ? 0 : 1)} MB`;
};

const VideoBackgroundPage: React.FC = () => {
    const { t } = useTranslation();
    const { isElectron } = useSettingsPage();

    const state = useVideoBackgroundStore(useShallow(s => ({
        enabled: s.enabled,
        mode: s.mode,
        size: s.size,
        followPlayback: s.followPlayback,
        fit: s.fit,
        opacity: s.opacity,
        blurPx: s.blurPx,
        offsetMs: s.offsetMs,
        quality: s.quality,
        ignoreCase: s.ignoreCase,
        cacheMode: s.cacheMode,
        preferLocal: s.preferLocal,
        cacheLimitMb: s.cacheLimitMb,
        cacheDirMode: s.cacheDirMode,
        cacheDirPath: s.cacheDirPath,
        status: s.status,
        setSetting: s.setSetting,
    })));

    const song = usePlaybackStore(selectDisplaySong);
    const pinned = useVideoBackgroundStore(s => s.pinned);
    const setPickerOpen = useVideoBackgroundStore(s => s.setPickerOpen);
    const forgetPin = useVideoBackgroundStore(s => s.forgetPin);
    const isPinned = Boolean(songKeyOf(song) && pinned[songKeyOf(song)]);
    const account = useVideoBackgroundStore(s => s.account);
    const refreshAccount = useVideoBackgroundStore(s => s.refreshAccount);
    const logout = useVideoBackgroundStore(s => s.logout);
    const setLoginOpen = useVideoBackgroundStore(s => s.setLoginOpen);

    const [stats, setStats] = useState<CacheStats | null>(null);
    const [busy, setBusy] = useState(false);

    const spec = cacheSpecOf(state);

    const refreshStats = useCallback(async () => {
        const api = window.electron?.videoBackground;
        if (!api) return;
        try {
            setStats(await api.cacheStats(spec));
        } catch (error) {
            console.warn('[视频背景] 读缓存统计失败', error);
            setStats({ ok: false, count: 0, bytes: 0, dir: '', error: 'stats-failed' });
        }
    }, [spec.mode, spec.path]);

    useEffect(() => {
        void refreshStats();
        void refreshAccount();
    }, [refreshStats, refreshAccount]);

    const clearCache = async () => {
        const api = window.electron?.videoBackground;
        if (!api) return;
        setBusy(true);
        try {
            setStats(await api.cacheClear(spec));
        } catch (error) {
            console.warn('[视频背景] 清空缓存失败', error);
        } finally {
            setBusy(false);
        }
    };

    return (
        <>
            <Group def={PLAYBACK}>
                <Row option={O.enable} note={t('options.videoBackgroundEnableDesc')}>
                    <Toggle checked={state.enabled} onChange={next => state.setSetting('enabled', next)} />
                </Row>
                <Row option={O.mode} note={t('options.videoBackgroundModeDesc')}>
                    <Segmented
                        value={state.mode}
                        options={[
                            { value: 'background', label: t('options.videoBackgroundModeBackground') },
                            { value: 'window', label: t('options.videoBackgroundModeWindow') },
                            { value: 'both', label: t('options.videoBackgroundModeBoth') },
                        ]}
                        onChange={next => state.setSetting('mode', next)}
                    />
                </Row>
                <Row option={O.size}>
                    <Segmented
                        value={state.size}
                        options={[
                            { value: 'small', label: t('options.videoBackgroundSizeSmall') },
                            { value: 'medium', label: t('options.videoBackgroundSizeMedium') },
                            { value: 'large', label: t('options.videoBackgroundSizeLarge') },
                        ]}
                        onChange={next => state.setSetting('size', next)}
                    />
                </Row>
                <Row option={O.fit}>
                    <Segmented
                        value={state.fit}
                        options={[
                            { value: 'cover', label: t('options.videoBackgroundFitCover') },
                            { value: 'contain', label: t('options.videoBackgroundFitContain') },
                        ]}
                        onChange={next => state.setSetting('fit', next)}
                    />
                </Row>
                <Row option={O.opacity}>
                    <Slider
                        value={Math.round(state.opacity * 100)}
                        min={20}
                        max={100}
                        step={5}
                        onChange={next => state.setSetting('opacity', next / 100)}
                        format={value => `${value}%`}
                    />
                </Row>
                <Row option={O.blur} note={t('options.videoBackgroundBlurDesc')}>
                    <Slider
                        value={state.blurPx}
                        min={0}
                        max={40}
                        step={1}
                        onChange={next => state.setSetting('blurPx', next)}
                        format={value => (value > 0 ? `${value}px` : t('options.videoBackgroundOff'))}
                    />
                </Row>
                <Row option={O.offset} note={t('options.videoBackgroundOffsetDesc')}>
                    <Slider
                        value={state.offsetMs}
                        min={-5000}
                        max={5000}
                        step={100}
                        onChange={next => state.setSetting('offsetMs', next)}
                        format={value => `${value > 0 ? '+' : ''}${(value / 1000).toFixed(1)}s`}
                    />
                </Row>
                <Row option={O.quality} note={t('options.videoBackgroundQualityDesc')}>
                    <Select
                        value={state.quality}
                        options={[
                            { value: '4k', label: '4K' },
                            { value: '1080p60', label: '1080P60' },
                            { value: '1080p', label: '1080P' },
                            { value: '720p', label: '720P' },
                            { value: '480p', label: '480P' },
                        ]}
                        onChange={next => state.setSetting('quality', next)}
                    />
                </Row>
                <Row
                    hint={state.status.phase === 'ready' ? `${state.status.author || ''}${state.status.bvid ? ` · ${state.status.bvid}` : ''}` : undefined}
                    note={t('options.videoBackgroundPickDesc')}
                >
                    <div className="flex items-center gap-2">
                        {isPinned && (
                            <Button onClick={() => forgetPin(song)}>{t('options.videoBackgroundForget')}</Button>
                        )}
                        <Button onClick={() => setPickerOpen(true)}>{t('options.videoBackgroundPick')}</Button>
                    </div>
                </Row>
                <Row notice={state.status.phase === 'failed'
                    ? t('options.videoBackgroundStatusFailed', { reason: state.status.error || 'unknown' })
                    : state.status.phase === 'ready'
                        ? t('options.videoBackgroundStatusReady', { title: state.status.title || state.status.bvid })
                        : t('options.videoBackgroundStatusIdle')}
                />
            </Group>

            <Group def={CACHE}>
                <Row option={O.ignoreCase} note={t('options.videoBackgroundIgnoreCaseDesc')}>
                    <Toggle checked={state.ignoreCase} onChange={next => state.setSetting('ignoreCase', next)} />
                </Row>
                <Row option={O.cacheMode} note={t('options.videoBackgroundCacheModeDesc')}>
                    <Select
                        value={state.cacheMode}
                        options={[
                            { value: 'off', label: t('options.videoBackgroundCacheOff') },
                            { value: 'picked', label: t('options.videoBackgroundCachePicked') },
                            { value: 'best', label: t('options.videoBackgroundCacheBest') },
                        ]}
                        onChange={next => state.setSetting('cacheMode', next)}
                    />
                </Row>
                <Row option={O.preferLocal} note={t('options.videoBackgroundPreferLocalDesc')}>
                    <Toggle checked={state.preferLocal} onChange={next => state.setSetting('preferLocal', next)} />
                </Row>
                <Row option={O.cacheLimit}>
                    <Slider
                        value={state.cacheLimitMb}
                        min={100}
                        max={20000}
                        step={100}
                        onChange={next => state.setSetting('cacheLimitMb', next)}
                        format={value => `${(value / 1024).toFixed(value >= 1024 ? 1 : 2)} GB`}
                    />
                </Row>
                <Row option={O.cacheDir} note={t('options.videoBackgroundCacheDirDesc')}>
                    <Select
                        value={state.cacheDirMode}
                        options={[
                            { value: 'auto', label: t('options.videoBackgroundDirAuto') },
                            { value: 'videos', label: t('options.videoBackgroundDirVideos') },
                            { value: 'downloads', label: t('options.videoBackgroundDirDownloads') },
                            { value: 'music', label: t('options.videoBackgroundDirMusic') },
                            { value: 'custom', label: t('options.videoBackgroundDirCustom') },
                        ]}
                        onChange={next => state.setSetting('cacheDirMode', next)}
                    />
                </Row>
                <Row option={O.cacheDirPath} note={t('options.videoBackgroundCacheDirPathDesc')}>
                    <TextField
                        value={state.cacheDirPath}
                        onChange={next => state.setSetting('cacheDirPath', next)}
                        onCommit={() => void refreshStats()}
                        placeholder={t('options.videoBackgroundCacheDirPathPlaceholder')}
                        disabled={state.cacheDirMode !== 'custom' || !isElectron}
                    />
                </Row>
                <Row
                    option={O.cacheManage}
                    hint={stats?.dir || undefined}
                    note={t('options.videoBackgroundCacheManageDesc')}
                >
                    <div className="flex items-center gap-3">
                        <Status tone={stats?.ok === false ? 'error' : undefined}>
                            {t('options.videoBackgroundCacheUsed', { size: formatBytes(stats?.bytes ?? 0), videos: stats?.count ?? 0 })}
                        </Status>
                        <Button onClick={() => void clearCache()} disabled={busy || !stats?.count}>
                            {t('options.videoBackgroundCacheClear')}
                        </Button>
                    </div>
                </Row>
            </Group>

            <Group def={ACCOUNT}>
                <Row
                    option={O.account}
                    note={t('options.videoBackgroundAccountDesc')}
                    hint={account?.loggedIn ? (account.vip ? t('options.videoBackgroundAccountVip') : t('options.videoBackgroundAccountNormal')) : undefined}
                >
                    <div className="flex items-center gap-3">
                        <Status tone={account?.loggedIn ? 'ok' : undefined}>
                            {account?.loggedIn
                                ? t('options.videoBackgroundLoggedIn', { name: account.uname || '—' })
                                : t('options.videoBackgroundLoggedOut')}
                        </Status>
                        <Button onClick={() => (account?.loggedIn ? void logout() : setLoginOpen(true))}>
                            {account?.loggedIn ? t('options.videoBackgroundLogout') : t('options.videoBackgroundLogin')}
                        </Button>
                    </div>
                </Row>
            </Group>
        </>
    );
};

export default VideoBackgroundPage;
