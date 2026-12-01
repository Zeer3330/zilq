import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { LocalSong } from '../../../src/types';

// test/unit/localLibrary/localFileMutations.test.ts
// 物理文件操作的纯校验：文件名、目录路径、绝对路径识别。句柄操作本身在真浏览器里跑。

const { getDirHandles } = vi.hoisted(() => ({
    getDirHandles: vi.fn(async () => ({} as Record<string, FileSystemDirectoryHandle>)),
}));
vi.mock('../../../src/services/db', () => ({ getDirHandles }));

import {
    isAbsolutePath,
    isValidAudioFileName,
    isValidRelativeDir,
    relativePathOf,
    deleteLocalSongFile,
    renameLocalSongFile,
} from '../../../src/components/local-library-manager/localFileMutations';

const song = (overrides: Partial<LocalSong> = {}): LocalSong => ({
    id: 's1',
    fileName: 'song.mp3',
    filePath: 'Root/歌手/song.mp3',
    duration: 1000,
    fileSize: 100,
    mimeType: 'audio/mpeg',
    addedAt: 1,
    title: 'song',
    titleOrigin: 'import',
    importedMetadata: { title: 'song', titleSource: 'filename', artistNames: [] },
    ...overrides,
});

beforeEach(() => vi.clearAllMocks());

describe('isValidAudioFileName', () => {
    it('accepts normal audio names', () => {
        expect(isValidAudioFileName('晴天.mp3')).toBe(true);
        expect(isValidAudioFileName('track.FLAC')).toBe(true);
        expect(isValidAudioFileName('a.b.m4a')).toBe(true);
    });

    it('rejects invalid names and non-audio extensions', () => {
        expect(isValidAudioFileName('')).toBe(false);
        expect(isValidAudioFileName('..')).toBe(false);
        expect(isValidAudioFileName('song.txt')).toBe(false);
        expect(isValidAudioFileName('song')).toBe(false);
        expect(isValidAudioFileName('a/b.mp3')).toBe(false);
        expect(isValidAudioFileName('a:b.mp3')).toBe(false);
        expect(isValidAudioFileName('song.mp3 ')).toBe(false);
        expect(isValidAudioFileName('song.')).toBe(false);
        expect(isValidAudioFileName('x'.repeat(256) + '.mp3')).toBe(false);
    });
});

describe('isValidRelativeDir', () => {
    it('accepts root and normal nested dirs', () => {
        expect(isValidRelativeDir('')).toBe(true);
        expect(isValidRelativeDir('专辑')).toBe(true);
        expect(isValidRelativeDir('歌手/专辑')).toBe(true);
    });

    it('rejects traversal, absolute and backslash paths', () => {
        expect(isValidRelativeDir('..')).toBe(false);
        expect(isValidRelativeDir('a/../b')).toBe(false);
        expect(isValidRelativeDir('/abs')).toBe(false);
        expect(isValidRelativeDir('C:/abs')).toBe(false);
        expect(isValidRelativeDir('a\\b')).toBe(false);
    });
});

describe('path helpers', () => {
    it('detects absolute paths (downloaded songs)', () => {
        expect(isAbsolutePath('F:/Program/Folia/test-library/x.mp3')).toBe(true);
        expect(isAbsolutePath('/home/user/x.mp3')).toBe(true);
        expect(isAbsolutePath('Root/歌手/x.mp3')).toBe(false);
    });

    it('relativePathOf returns null for downloaded songs', () => {
        expect(relativePathOf(song())).toBe('Root/歌手/song.mp3');
        expect(relativePathOf(song({ filePath: 'F:/music/x.mp3' }))).toBeNull();
    });
});

describe('handle-required operations', () => {
    it('refuses physical ops for songs with no directory handle', async () => {
        const downloaded = song({ filePath: 'F:/music/x.mp3' });
        expect(await renameLocalSongFile(downloaded, 'new.mp3')).toEqual({ ok: false, reason: 'no-handle' });
        expect(await deleteLocalSongFile(downloaded)).toEqual({ ok: false, reason: 'no-handle' });
    });

    it('refuses rename with invalid name before touching handles', async () => {
        expect(await renameLocalSongFile(song(), '../escape.mp3')).toEqual({ ok: false, reason: 'bad-extension' });
    });
});
