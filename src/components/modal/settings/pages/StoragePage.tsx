import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { LYRIC_EXPORT_COMMAND_ID } from '../../../command-palette/commands/lyricExportCommands';
import ConfirmDialog from '../../../shared/ConfirmDialog';
import { clearAllData } from '../../../../services/db';
import { openCommandPaletteCommand } from '../../../../stores/useAppViewStore';
import { useAudioSettingsStore } from '../../../../stores/useAudioSettingsStore';
import { closeSettings } from '../../../../stores/useSettingsModalStore';
import { Button, Chips, CopyValue, FoldedGroup, Group, Row, Select, Toggle, Value, useSettingsKitTheme, type SettingsOptionDef } from '../kit';
import { useSettingsPage } from './settingsPageContext';
import ConfigTransferRows from './storage/ConfigTransferRows';
import { useDownloadSettingsStore, MAX_DOWNLOAD_CONCURRENT, MAX_DOWNLOAD_RETRIES } from '../../../../stores/useDownloadSettingsStore';
import { SONG_DOWNLOAD_QUALITIES } from '../../../../stores/useSongDownloadStore';
import FolderWatchGroup from './storage/FolderWatchGroup';
import SongNotesTransferRows from './storage/SongNotesTransferRows';
import { BACKUP, CACHE_ROWS, CACHES, MEDIA, O, SONG_DOWNLOAD } from './storage/options';

// src/components/modal/settings/pages/StoragePage.tsx
// The 存储与备份 page: what Folia keeps on disk and how to carry its look to another Folia. The
// song cache first (on or off, and in the desktop app where it is and how large it may grow), then
// what each kind of cache takes with a button to clear it, the watch on imported folders, and a
// folded group for copying and pasting the visual settings as a config code, and for exporting and
// importing the scratchpad's moments (song comments and tags). The cache sizes and
// the cache folder are the settings dialog's own state.

export const OPTIONS: SettingsOptionDef[] = [...Object.values(O), ...CACHE_ROWS.map(row => row.option)];

// Zero is "no ceiling", which is a real answer rather than a missing one, so it gets a name.
const CACHE_LIMITS_GB = [1, 2, 5, 10, 20, 50, 0];

const StoragePage: React.FC = () => {
    const { t } = useTranslation();
    const { isElectron, viewProps } = useSettingsPage();
    const { isDaylight } = useSettingsKitTheme();
    const { cacheDirectory, cacheDirectoryIsDefault, cacheDirectoryStatus, cacheSizes, isCleaning, mediaCount, onChooseCacheDirectory, onClear } = viewProps.storage;
    const mediaCacheEnabled = useAudioSettingsStore(state => state.enableMediaCache);
    const setMediaCacheEnabled = useAudioSettingsStore(state => state.handleToggleMediaCache);
    const cacheLimitGb = useAudioSettingsStore(state => state.mediaCacheLimitGb);
    const setCacheLimitGb = useAudioSettingsStore(state => state.handleSetMediaCacheLimitGb);
    const [clearingAll, setClearingAll] = useState<'no' | 'asking' | 'running'>('no');
    const [importingLibrary, setImportingLibrary] = useState(false);
    const downloadSettings = useDownloadSettingsStore();
    const chooseDownloadDirectory = async () => {
        const electron = window.electron;
        if (!electron?.chooseSongDownloadDirectory) return;
        const picked = await electron.chooseSongDownloadDirectory(downloadSettings.downloadDirectory);
        if (!picked.canceled && picked.path) downloadSettings.setDirectory(picked.path);
    };
    // 下载目录在这里设完不等于进了乐库：走一次和本地音乐页相同的导入（选中的文件夹会成为导入根）。
    const importDownloadedFolder = async () => {
        if (importingLibrary) return;
        setImportingLibrary(true);
        try {
            const { importFolder } = await import('../../../../services/localMusicService');
            await importFolder();
        } catch (error) {
            console.warn('[Settings] import folder failed', error);
        } finally {
            setImportingLibrary(false);
        }
    };

    // Everything the app stored goes, so it starts again from an empty state — except song comments
    // (FoliaSongNotesDB), which the user chose to keep (2026-11-24); the confirm text says so.
    const clearEverything = async () => {
        setClearingAll('running');
        await clearAllData();
        window.location.reload();
    };

    return (
        <>
            <Group def={MEDIA}>
                <Row option={O.mediaCache} hint={t('options.enableMediaCacheDesc')}>
                    <Toggle checked={mediaCacheEnabled} onChange={setMediaCacheEnabled} />
                </Row>
                {isElectron && (
                    <>
                        <Row
                            option={O.cacheDirectory}
                            hint={t(cacheDirectoryIsDefault ? 'options.cacheDirectoryDefaultHint' : 'options.cacheDirectoryCustomHint')}
                        >
                            {cacheDirectory ? <CopyValue value={cacheDirectory} /> : <Value>...</Value>}
                            <Button onClick={onChooseCacheDirectory} disabled={cacheDirectoryStatus !== 'idle'}>
                                {t('options.chooseCacheDirectory')}
                            </Button>
                        </Row>
                        <Row option={O.cacheLimit} hint={t('options.mediaCacheLimitDesc')}>
                            <Select
                                value={String(cacheLimitGb)}
                                options={CACHE_LIMITS_GB.map(gigabytes => ({
                                    value: String(gigabytes),
                                    label: gigabytes === 0 ? t('options.mediaCacheLimitNone') : `${gigabytes} GB`,
                                }))}
                                onChange={value => setCacheLimitGb(Number(value))}
                            />
                        </Row>
                    </>
                )}
                <Row label={t('options.cachedSongsCount')}>
                    <Value>{mediaCount} · {cacheSizes.media}</Value>
                </Row>
            </Group>

            {isElectron && (
                <Group def={SONG_DOWNLOAD}>
                    <Row option={O.downloadDirectory} label={t('options.downloadDirectory')} hint={t('options.downloadDirectoryDesc')}>
                        {downloadSettings.downloadDirectory
                            ? <CopyValue value={downloadSettings.downloadDirectory} />
                            : <Value>{t('options.downloadDirectoryUnset')}</Value>}
                        <Button onClick={() => { void chooseDownloadDirectory(); }}>{t('options.chooseDirectory')}</Button>
                    </Row>
                    <Row option={O.downloadQuality} label={t('options.downloadQuality')} hint={t(downloadSettings.autoDownload ? 'options.downloadQualityAutoHint' : 'options.downloadQualityDesc')}>
                        <Select
                            value={downloadSettings.defaultQuality}
                            options={SONG_DOWNLOAD_QUALITIES.map(q => ({ value: q.value, label: q.label }))}
                            onChange={downloadSettings.setQuality}
                            disabled={downloadSettings.autoDownload}
                        />
                    </Row>
                    <Row option={O.downloadAuto} label={t('options.downloadAuto')} hint={t('options.downloadAutoDesc')}>
                        <Toggle checked={downloadSettings.autoDownload} onChange={downloadSettings.setAutoDownload} />
                    </Row>
                    {downloadSettings.autoDownload && (
                        <Row option={O.downloadAutoQualities} label={t('options.downloadAutoQualities')} hint={t('options.downloadAutoQualitiesDesc')}>
                            <Chips
                                items={SONG_DOWNLOAD_QUALITIES.map(q => ({
                                    id: q.value,
                                    label: q.label,
                                    checked: downloadSettings.autoQualities.includes(q.value),
                                    onChange: () => downloadSettings.toggleAutoQuality(q.value),
                                }))}
                            />
                        </Row>
                    )}
                    <Row option={O.downloadArtistSubdir} label={t('options.downloadArtistSubdir')} hint={t('options.downloadArtistSubdirDesc')}>
                        <Toggle checked={downloadSettings.artistSubdir} onChange={downloadSettings.setArtistSubdir} />
                    </Row>
                    <Row option={O.downloadAddToLibrary} label={t('options.downloadAddToLibrary')} hint={t('options.downloadAddToLibraryDesc')}>
                        <Toggle checked={downloadSettings.addToLibrary} onChange={downloadSettings.setAddToLibrary} />
                    </Row>
                    <Row option={O.downloadImportLibrary} label={t('options.downloadImportLibrary')} hint={t('options.downloadImportLibraryDesc')}>
                        <Button variant="quiet" onClick={() => { void importDownloadedFolder(); }} disabled={importingLibrary}>
                            {importingLibrary ? t('localMusic.importing') : t('localMusic.importFolder')}
                        </Button>
                    </Row>
                    <Row option={O.downloadConcurrency} label={t('options.downloadConcurrency')} hint={t('options.downloadConcurrencyDesc')}>
                        <Select
                            value={String(downloadSettings.maxConcurrent)}
                            options={Array.from({ length: MAX_DOWNLOAD_CONCURRENT }, (_, index) => ({
                                value: String(index + 1),
                                label: t('options.downloadConcurrencyCount', { count: index + 1 }),
                            }))}
                            onChange={v => downloadSettings.setMaxConcurrent(Number(v))}
                        />
                    </Row>
                    <Row option={O.downloadRetries} label={t('options.downloadRetries')} hint={t('options.downloadRetriesDesc')}>
                        <Select
                            value={String(downloadSettings.retryCount)}
                            options={Array.from({ length: MAX_DOWNLOAD_RETRIES + 1 }, (_, index) => ({
                                value: String(index),
                                label: index === 0 ? t('options.downloadRetriesNone') : t('options.downloadRetriesCount', { count: index }),
                            }))}
                            onChange={v => downloadSettings.setRetryCount(Number(v))}
                        />
                    </Row>
                </Group>
            )}

            <Group
                def={CACHES}
                action={(
                    <Button variant="quiet" onClick={() => setClearingAll('asking')} disabled={clearingAll === 'running'}>
                        {clearingAll === 'running' ? t('options.cacheClearing') : t('options.clearAll')}
                    </Button>
                )}
            >
                {CACHE_ROWS.map(({ category, option }) => (
                    <Row key={category} option={option}>
                        <Value>{cacheSizes[category]}</Value>
                        {category === 'lyrics' && (
                            // Named for the Ponder hint of the lyric export, which finds its entry by this attribute.
                            <span data-ponder-lyric-export-settings-entry className="contents">
                                <Button
                                    onClick={() => {
                                        openCommandPaletteCommand(LYRIC_EXPORT_COMMAND_ID);
                                        closeSettings();
                                    }}
                                >
                                    {t('lyricExport.settingsEntry')}
                                </Button>
                            </span>
                        )}
                        <Button onClick={() => onClear(category)} disabled={isCleaning === category}>
                            {isCleaning === category ? t('options.cacheClearing') : t('ui.clear')}
                        </Button>
                    </Row>
                ))}
            </Group>

            <FolderWatchGroup />

            <FoldedGroup def={BACKUP}>
                <ConfigTransferRows />
                <SongNotesTransferRows />
            </FoldedGroup>

            <ConfirmDialog
                isOpen={clearingAll === 'asking'}
                title={t('options.clearAll')}
                description={t('options.confirmClearAll')}
                confirmVariant="danger"
                isDaylight={isDaylight}
                onConfirm={() => void clearEverything()}
                onClose={() => setClearingAll('no')}
            />
        </>
    );
};

export default StoragePage;
