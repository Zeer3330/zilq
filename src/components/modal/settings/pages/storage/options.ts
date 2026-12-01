import { isLocalLibraryAutoScanSupported } from '../../../../../services/localLibraryAutoScan';
import { option, type SettingsGroupDef } from '../../kit';

// src/components/modal/settings/pages/storage/options.ts
// The groups and options of the 存储与备份 page, declared apart from the page so the files that
// draw its rows name the same ones. The four group ids are the ids other code opens the settings on.

export const MEDIA: SettingsGroupDef = { id: 'mediaCache', titleKey: 'options.mediaCache' };
export const CACHES: SettingsGroupDef = { id: 'cacheDetails', titleKey: 'options.cacheDetails' };
// 歌曲下载：目录、音质、归档与队列参数，只在桌面端画。
export const SONG_DOWNLOAD: SettingsGroupDef = { id: 'songDownload', titleKey: 'options.songDownload', electronOnly: true };
// Drawn only where the browser can watch a folder (FolderWatchGroup).
export const WATCH: SettingsGroupDef = { id: 'localLibraryWatch', titleKey: 'options.localLibraryWatch', available: isLocalLibraryAutoScanSupported };
export const BACKUP: SettingsGroupDef = { id: 'importExportTitle', titleKey: 'options.importExportTitle' };

/** What the app keeps on disk, one row each, in the order they are drawn. */
export const CACHE_ROWS = [
    { category: 'playlist', option: option(CACHES, 'cachePlaylist', 'options.playlistData') },
    { category: 'lyrics', option: option(CACHES, 'cacheLyrics', 'options.lyrics') },
    { category: 'cover', option: option(CACHES, 'cacheCover', 'options.covers') },
    { category: 'media', option: option(CACHES, 'cacheMedia', 'options.mediaFiles') },
    { category: 'analysis', option: option(CACHES, 'cacheAnalysis', 'options.analysisData') },
    { category: 'volumeBalance', option: option(CACHES, 'cacheVolumeBalance', 'options.volumeBalanceData') },
] as const;

export const O = {
    mediaCache: option(MEDIA, 'enableMediaCache', 'options.enableMediaCache'),
    cacheDirectory: option(MEDIA, 'cacheDirectory', 'options.cacheDirectory', { electronOnly: true }),
    cacheLimit: option(MEDIA, 'mediaCacheLimit', 'options.mediaCacheLimit', { electronOnly: true }),
    // 歌曲下载（StoragePage 的「歌曲下载」一组）。
    downloadDirectory: option(SONG_DOWNLOAD, 'downloadDirectory', 'options.downloadDirectory', { electronOnly: true }),
    downloadQuality: option(SONG_DOWNLOAD, 'downloadQuality', 'options.downloadQuality', { electronOnly: true }),
    downloadAuto: option(SONG_DOWNLOAD, 'downloadAuto', 'options.downloadAuto', { electronOnly: true }),
    downloadAutoQualities: option(SONG_DOWNLOAD, 'downloadAutoQualities', 'options.downloadAutoQualities', { electronOnly: true }),
    downloadArtistSubdir: option(SONG_DOWNLOAD, 'downloadArtistSubdir', 'options.downloadArtistSubdir', { electronOnly: true }),
    downloadAddToLibrary: option(SONG_DOWNLOAD, 'downloadAddToLibrary', 'options.downloadAddToLibrary', { electronOnly: true }),
    downloadImportLibrary: option(SONG_DOWNLOAD, 'downloadImportLibrary', 'options.downloadImportLibrary', { electronOnly: true }),
    downloadConcurrency: option(SONG_DOWNLOAD, 'downloadConcurrency', 'options.downloadConcurrency', { electronOnly: true }),
    downloadRetries: option(SONG_DOWNLOAD, 'downloadRetries', 'options.downloadRetries', { electronOnly: true }),
    autoScan: option(WATCH, 'localLibraryAutoScan', 'options.localLibraryAutoScan'),
    exportConfig: option(BACKUP, 'exportConfig', 'options.exportThemeLabel'),
    importConfig: option(BACKUP, 'importConfig', 'options.importBtn'),
    // 速记簿「时刻」的导出、导入（SongNotesTransferRows）。模组那一行只在这台设备上有模组的库时画，搜索也照样列出：
    // 落到这一组时它不在，落点就是上面那一行。
    songNotes: option(BACKUP, 'songNotesTransfer', 'songNotes.transferLabel'),
    musicNotesMod: option(BACKUP, 'musicNotesModImport', 'songNotes.importModLabel'),
};
