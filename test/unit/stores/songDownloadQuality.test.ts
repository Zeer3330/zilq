// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LocalSong, SongResult } from '../../../src/types';

// test/unit/stores/songDownloadQuality.test.ts
// 同一首歌多档位并存的几处纯逻辑：任务 id、文件名、红心身份、自动下载设置。
// 存储与歌名规则一旦回退，去重/覆盖/红心会各自出错，所以用单测钉住。

const createStorage = (initial: Record<string, string> = {}) => {
    const values = new Map(Object.entries(initial));
    return {
        values,
        getItem: (key: string) => values.get(key) ?? null,
        setItem: (key: string, value: string) => { values.set(key, value); },
        removeItem: (key: string) => { values.delete(key); },
        clear: () => values.clear(),
        key: (index: number) => [...values.keys()][index] ?? null,
        get length() { return values.size; },
    };
};

const onlineSong = {
    id: 'netease-2730328488',
    name: '褪黑素2.0',
    artists: [{ id: 'a1', name: '江皓南' }],
    album: { id: 'al1', name: '褪黑素2.0', coverUrl: '' },
    durationMs: 200000,
    sourceRef: { kind: 'online', providerId: 'netease', mediaId: '2730328488' },
} as unknown as SongResult;

const downloadedLocal = {
    id: 'download-1',
    fileName: '褪黑素2.0 - 江皓南 (128k).mp3',
    filePath: 'D:\\Music\\江皓南\\褪黑素2.0 - 江皓南 (128k).mp3',
    duration: 200000,
    fileSize: 1000,
    mimeType: 'audio/mpeg',
    addedAt: 1,
    title: '褪黑素2.0',
    titleOrigin: 'import',
    importedMetadata: { title: '褪黑素2.0', titleSource: 'embedded', artistNames: ['江皓南'], albumName: '褪黑素2.0' },
    onlineMetadata: { source: 'netease', songId: '2730328488', title: '褪黑素2.0', artists: [{ name: '江皓南', id: 'a1' }], matchMode: 'auto', matchedAt: 1 },
    libraryOrigin: 'download',
    carrierSource: 'lxmusic',
    downloadQuality: 'standard',
} as unknown as LocalSong;

describe('同一首歌的不同档位', () => {
    beforeEach(() => vi.resetModules());
    afterEach(() => vi.unstubAllGlobals());

    it('任务 id 按档位区分，同一档位仍然稳定', async () => {
        const { downloadJobIdOf } = await import('../../../src/stores/useSongDownloadStore');
        expect(downloadJobIdOf('123', 'standard')).not.toBe(downloadJobIdOf('123', 'lossless'));
        expect(downloadJobIdOf('123', 'standard')).toBe('123::standard');
    });

    it('文件名带上档位，不同档位不会写到同一个文件', async () => {
        const { downloadFileNameOf } = await import('../../../src/services/downloadedSongLibrary');
        expect(downloadFileNameOf(onlineSong, 'mp3', 'standard')).not.toBe(downloadFileNameOf(onlineSong, 'mp3', 'high'));
        expect(downloadFileNameOf(onlineSong, 'mp3', 'standard')).toBe('褪黑素2.0 - 江皓南 (128k).mp3');
        expect(downloadFileNameOf(onlineSong, 'flac', 'lossless')).toBe('褪黑素2.0 - 江皓南 (FLAC).flac');
        // 没传档位的老调用保持原样。
        expect(downloadFileNameOf(onlineSong, 'mp3')).toBe('褪黑素2.0 - 江皓南.mp3');
    });

    it('本地下载曲的红心认线上原曲身份，队列身份仍是 local:', async () => {
        const [{ buildLocalQueue }, { getPlaybackSongKey, getUnifiedLikeKeys }] = await Promise.all([
            import('../../../src/services/playbackAdapters'),
            import('../../../src/utils/appPlaybackGuards'),
        ]);
        const song = buildLocalQueue([downloadedLocal])[0]!;
        expect(getPlaybackSongKey(song)).toBe('local:download-1');
        expect(getUnifiedLikeKeys(song)).toContain('online:netease:2730328488');
    });
});

describe('自动下载设置', () => {
    beforeEach(() => vi.resetModules());
    afterEach(() => vi.unstubAllGlobals());

    it('默认关闭；打开并勾选档位后写回存储', async () => {
        vi.stubGlobal('localStorage', createStorage());
        const { useDownloadSettingsStore } = await import('../../../src/stores/useDownloadSettingsStore');
        const state = () => useDownloadSettingsStore.getState();
        expect(state().autoDownload).toBe(false);
        expect(state().autoQualities).toEqual(['standard', 'high', 'lossless']);

        state().setAutoDownload(true);
        state().toggleAutoQuality('hires');
        state().toggleAutoQuality('standard');
        expect(state().autoDownload).toBe(true);
        expect(state().autoQualities).toEqual(['high', 'lossless', 'hires']);
        expect(localStorage.getItem('song_download_auto_download')).toBe('1');
        expect(localStorage.getItem('song_download_auto_qualities')).toBe('high,lossless,hires');
    });

    it('读回已有的勾选，且全部取消时退回默认档避免开关空转', async () => {
        vi.stubGlobal('localStorage', createStorage({
            song_download_auto_download: '1',
            song_download_auto_qualities: 'lossless,hires',
        }));
        const { useDownloadSettingsStore } = await import('../../../src/stores/useDownloadSettingsStore');
        const state = () => useDownloadSettingsStore.getState();
        expect(state().autoDownload).toBe(true);
        expect(state().autoQualities).toEqual(['lossless', 'hires']);

        state().toggleAutoQuality('lossless');
        state().toggleAutoQuality('hires');
        expect(state().autoQualities).toEqual(['standard', 'high', 'lossless']);
    });
});
