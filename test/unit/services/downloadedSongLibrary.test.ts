import { describe, expect, it, vi, beforeEach } from 'vitest';
import type { LocalSong, SongResult, UnifiedSong } from '../../../src/types';

// 下载即完整入库：元数据+封面+歌词写进本地乐库。mock 掉 db/网络/封面，
// 验证构造出的 LocalSong 带精确 id、来源=download、歌词与封面都落地。

const mocks = vi.hoisted(() => ({
    getLocalSongs: vi.fn(async () => [] as unknown[]),
    saveLocalSong: vi.fn(async () => undefined),
    saveToCache: vi.fn(async () => undefined),
    prepareLocalCoverBlob: vi.fn(async () => ({ assetId: 'cover-asset-1', blob: new Blob() })),
    stageLocalCoverAsset: vi.fn(() => true),
}));
const { getLocalSongs, saveLocalSong, saveToCache, stageLocalCoverAsset } = mocks;

vi.mock('../../../src/services/db', () => ({ getLocalSongs: mocks.getLocalSongs, saveLocalSong: mocks.saveLocalSong, saveToCache: mocks.saveToCache }));
vi.mock('../../../src/services/localCoverAssetService', () => ({ prepareLocalCoverBlob: mocks.prepareLocalCoverBlob, stageLocalCoverAsset: mocks.stageLocalCoverAsset }));

import { downloadFileNameOf, findDownloadedSongByPath, registerDownloadedSong } from '../../../src/services/downloadedSongLibrary';

const song = {
    id: 'kg:697712b7504da5541c3ed4d117ae1018',
    name: '如果当时',
    artists: [{ id: 'a1', name: '许嵩' }],
    album: { id: 'al1', name: '如果当时', coverUrl: 'https://example.com/cover.jpg' },
    durationMs: 300000,
    sourceRef: {
        kind: 'online', providerId: 'lxmusic', mediaId: 'kg:697712b7504da5541c3ed4d117ae1018',
        providerData: { platformKey: 'kg' },
    },
} as unknown as SongResult;

const ticket = {
    url: 'folia-mod://lxmusic/_media/download/...', fileName: '如果当时 - 许嵩.mp3',
    quality: 'lossless', viaScriptId: 's1', viaScriptName: '星海', expiresAt: 0,
};

beforeEach(() => {
    vi.clearAllMocks();
    globalThis.fetch = vi.fn(async () => ({ ok: true, blob: async () => new Blob(['x']) })) as never;
});

describe('registerDownloadedSong', () => {
    it('returns the entry already stored for the same file instead of writing a second one', async () => {
        const existing = { id: 'download-existing', filePath: 'D:////Music////许嵩////如果当时.mp3', title: '如果当时' };
        getLocalSongs.mockResolvedValueOnce([existing]);
        const result = await registerDownloadedSong({ ticket, song, filePath: existing.filePath, fileSize: 1, quality: 'lossless' });
        expect(result).toBe(existing);
        expect(saveLocalSong).not.toHaveBeenCalled();
    });

    it('stores a complete LocalSong with exact id, download origin and cover asset', async () => {
        const lyrics = { lines: [{ fullText: '词', startTime: 0, endTime: 1000, words: [] }], isWordByWord: false };
        const result = await registerDownloadedSong({ ticket, song, filePath: 'D:\\Music\\许嵩\\如果当时.mp3', fileSize: 12345, lyrics: lyrics as never, quality: 'lossless' });

        expect(result.libraryOrigin).toBe('download');
        expect(result.title).toBe('如果当时');
        expect(result.onlineMetadata?.songId).toBe('kg:697712b7504da5541c3ed4d117ae1018');
        expect(result.onlineMetadata?.source).toBe('kg');
        expect(result.localCoverAssetId).toBe('cover-asset-1');
        expect(result.matchedLyrics).toBe(lyrics);
        expect(saveLocalSong).toHaveBeenCalledOnce();
        expect(saveToCache).toHaveBeenCalledOnce();
        expect(stageLocalCoverAsset).toHaveBeenCalledWith('cover-asset-1', expect.anything());
    });

    it('keeps the official-source identity while marking lxmusic as the audio carrier', async () => {
        const officialSong = {
            ...song,
            id: 'xxxhashofkugou',
            sourceRef: { kind: 'online', providerId: 'kugou', mediaId: 'xxxhashofkugou' },
        } as unknown as SongResult;
        const result = await registerDownloadedSong({
            ticket, song: officialSong, carrier: song,
            filePath: 'D:\\Music\\如果当时.mp3', fileSize: 100, lyrics: null, quality: 'standard',
        });
        expect(result.onlineMetadata?.source).toBe('kugou');
        expect(result.onlineMetadata?.songId).toBe('xxxhashofkugou');
        expect(result.carrierSource).toBe('lxmusic');
    });

    it('still registers without cover/lyrics when those fail', async () => {
        globalThis.fetch = vi.fn(async () => { throw new Error('offline'); }) as never;
        const result = await registerDownloadedSong({ ticket, song, filePath: 'D:\\Music\\song.mp3', fileSize: 100, lyrics: null, quality: 'standard' });
        expect(result.libraryOrigin).toBe('download');
        expect(result.localCoverAssetId).toBeUndefined();
        expect(saveLocalSong).toHaveBeenCalledOnce();
        expect(saveToCache).not.toHaveBeenCalled();
    });

    it('adopts the entry the folder scan created for the same file instead of adding a second one', async () => {
        // 扫描先一步建的那条：记的是 root 下的相对路径、同大小，按路径查重对不上。
        const scanned = {
            id: 'local-scan-1',
            filePath: 'Music/许嵩/如果当时.flac',
            folderName: 'Music/许嵩',
            fileSize: 12345,
            title: '如果当时',
            titleOrigin: 'import',
            importedMetadata: { title: '如果当时', titleSource: 'filename', artistNames: ['许嵩'] },
            libraryOrigin: 'import',
        } as unknown as LocalSong;
        getLocalSongs.mockResolvedValueOnce([scanned]);

        const result = await registerDownloadedSong({
            ticket, song, filePath: 'D:\\Music\\许嵩\\如果当时.flac', fileSize: 12345, quality: 'lossless',
        });

        expect(result.id).toBe('local-scan-1');
        expect(result.libraryOrigin).toBe('download');
        expect(saveLocalSong).toHaveBeenCalledOnce();
    });

    it('announces the library update so the local list reloads after a download finishes', async () => {
        const dispatchEvent = vi.fn();
        vi.stubGlobal('window', { dispatchEvent });

        await registerDownloadedSong({ ticket, song, filePath: 'D:\\Music\\许嵩\\如果当时.mp3', fileSize: 12345, quality: 'lossless' });

        expect(dispatchEvent).toHaveBeenCalledWith(expect.objectContaining({ type: 'folia-local-music-updated' }));
        vi.unstubAllGlobals();
    });
});

describe('findDownloadedSongByPath', () => {
    it('turns the downloaded file into a local song the queue row can play', async () => {
        const localSong = {
            id: 'download-1', title: '晴天', fileName: '晴天.mp3',
            filePath: 'D:\\Music\\周杰伦\\晴天.mp3', duration: 200,
            titleOrigin: 'import', importedMetadata: { title: '晴天', titleSource: 'embedded', artistNames: ['周杰伦'] },
            libraryOrigin: 'download',
        } as unknown as LocalSong;
        getLocalSongs.mockResolvedValueOnce([localSong]);

        const song = await findDownloadedSongByPath('D:/Music/周杰伦/晴天.mp3');

        const unified = song as UnifiedSong;
        expect(unified.localRef?.songId).toBe('download-1');
        expect(unified.name).toBe('晴天');
        expect(unified.isLocal).toBe(true);
    });
});
