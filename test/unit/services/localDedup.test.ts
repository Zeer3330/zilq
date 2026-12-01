import { describe, expect, it } from 'vitest';
import type { LocalSong, SongResult } from '../../../src/types';
import { buildDedupGroups, countDedupRemovals } from '../../../src/services/localDedup';
import {
    isSameSong,
    localSongIdentity,
    localSongIdentityKey,
    onlineSongIdentity,
    onlineSongIdentityKey,
} from '../../../src/utils/songIdentity';

const local = (id: string, title: string, artist: string, extra: Partial<LocalSong> = {}): LocalSong => ({
    id,
    fileName: `${title} - ${artist}.mp3`,
    filePath: `root/${title} - ${artist}.mp3`,
    duration: 200000,
    fileSize: 1000,
    mimeType: 'audio/mpeg',
    addedAt: 1,
    title,
    titleOrigin: 'import',
    importedMetadata: { title, titleSource: 'embedded', artistNames: [artist] },
    ...extra,
});

const online = (id: string, name: string, artist: string): SongResult => ({
    id,
    name,
    artists: [{ id: 0, name: artist }],
    album: { id: 0, name: '' },
    durationMs: 200000,
});

describe('songIdentity', () => {
    it('标题与歌手互换视为同一首', () => {
        expect(localSongIdentityKey(local('a', '晴天', '梦里啥都有')))
            .toBe(localSongIdentityKey(local('b', '梦里啥都有', '晴天')));
    });

    it('不同歌手、不同版本各自保留', () => {
        const base = localSongIdentityKey(local('a', '晴天', '周杰伦'));
        expect(base).not.toBe(localSongIdentityKey(local('b', '晴天', '清柚')));
        expect(base).not.toBe(localSongIdentityKey(local('c', '晴天 (女声版)', 'GYBeat')));
    });

    it('忽略大小写、空格与繁简', () => {
        expect(localSongIdentityKey(local('a', ' 晴天 ', 'Jay Chou')))
            .toBe(localSongIdentityKey(local('b', '晴天', 'jaychou')));
        expect(localSongIdentityKey(local('c', '晴天', '周杰倫')))
            .toBe(localSongIdentityKey(local('d', '晴天', '周杰伦')));
    });

    it('本地歌与在线歌用同一口径，能对上', () => {
        expect(localSongIdentityKey(local('a', '晴天', '周杰伦')))
            .toBe(onlineSongIdentityKey(online('n', '晴天', '周杰伦')));
        expect(onlineSongIdentityKey(online('n', '晴天 (女声版)', 'GYBeat')))
            .toBe(localSongIdentityKey(local('a', '晴天 (女声版)', 'GYBeat')));
    });

    it('信息不足时返回 null', () => {
        expect(localSongIdentityKey(local('a', '', '周杰伦'))).toBeNull();
        expect(onlineSongIdentityKey(online('n', '晴天', ''))).toBeNull();
    });
});

describe('buildDedupGroups', () => {
    it('只把同曲分到一组，保留元数据更全的那条', () => {
        const keep = local('keep', '晴天', '周杰伦', { localCoverAssetId: 'cover-a' });
        const drop = local('drop', '周杰伦', '晴天', { addedAt: 2 });
        const other = local('other', '晴天', '清柚');
        const groups = buildDedupGroups([drop, keep, other]);
        expect(groups).toHaveLength(1);
        expect(groups[0].keepId).toBe('keep');
        expect(groups[0].removeIds).toEqual(['drop']);
        expect(countDedupRemovals(groups)).toBe(1);
    });

    it('同组三条默认清理两条，版本不同的不进组', () => {
        const a = local('a', '晴天', '旺仔小乔');
        const b = local('b', '晴天', '旺仔小乔', { addedAt: 2, fileSize: 2000 });
        const c = local('c', '旺仔小乔', '晴天', { addedAt: 3 });
        const version = local('d', '晴天 (女声版)', 'GYBeat');
        const groups = buildDedupGroups([a, b, c, version]);
        expect(groups).toHaveLength(1);
        expect(groups[0].songs).toHaveLength(3);
        expect(groups[0].keepId).toBe('b');
        expect(countDedupRemovals(groups)).toBe(2);
    });

    it('单数或信息不全的歌不成组', () => {
        expect(buildDedupGroups([local('a', '晴天', '周杰伦')])).toHaveLength(0);
        expect(buildDedupGroups([local('a', '', '周杰伦'), local('b', '', '周杰伦')])).toHaveLength(0);
    });
});

describe('同名不同版本', () => {
    const withArtists = (id: string, artistNames: string[], extra: Partial<LocalSong> = {}): LocalSong => (
        local(id, '不为谁而作的歌', artistNames[0], {
            importedMetadata: { title: '不为谁而作的歌', titleSource: 'embedded', artistNames },
            ...extra,
        })
    );

    it('现场版多一位合唱、时长也更长时，不和录音室版合并', () => {
        const studio = withArtists('studio', ['林俊杰']);
        const live = withArtists('live', ['林俊杰', '徐佳莹'], { duration: 268669 });

        expect(isSameSong(localSongIdentity(studio), localSongIdentity(live))).toBe(false);
        expect(buildDedupGroups([studio, live])).toHaveLength(0);
    });

    it('阵容相同但时长差超过 3 秒，也是另一版', () => {
        const studio = withArtists('studio', ['林俊杰']);
        const live = withArtists('live', ['林俊杰'], { duration: 268669 });

        expect(buildDedupGroups([studio, live])).toHaveLength(0);
    });

    it('同一首的两个音质文件仍算重复，只是时长差一两秒', () => {
        const flac = withArtists('flac', ['林俊杰'], { fileSize: 3000 });
        const hires = withArtists('hires', ['林俊杰'], { fileSize: 4000, duration: 201500 });

        const groups = buildDedupGroups([flac, hires]);

        expect(groups).toHaveLength(1);
        expect(groups[0].removeIds).toEqual(['flac']);
    });

    it('同一平台同一 id 直接算同一条，不受时长差异影响', () => {
        const metadata = {
            source: 'kugou' as const,
            songId: '028D2699C994D394E1F2984A560CA7DB',
            title: '不为谁而作的歌',
            artists: [{ name: '林俊杰' }],
            matchMode: 'auto' as const,
            matchedAt: 1,
        };
        const left = withArtists('left', ['林俊杰'], { onlineMetadata: metadata });
        const right = withArtists('right', ['林俊杰'], { duration: 400000, onlineMetadata: { ...metadata } });

        expect(isSameSong(localSongIdentity(left), localSongIdentity(right))).toBe(true);
    });

    it('下载查重：本地记录与在线歌靠平台 id 或阵容时长对得上才算已下载', () => {
        const localEntry = withArtists('local', ['林俊杰'], { duration: 265000 });
        const studioOnline: SongResult = { ...online('kg:028d…', '不为谁而作的歌', '林俊杰'), durationMs: 265000 };
        const liveOnline: SongResult = {
            ...online('kg:897431…', '不为谁而作的歌', '林俊杰'),
            durationMs: 268669,
            artists: [{ id: 1, name: '林俊杰' }, { id: 2, name: '徐佳莹' }],
        };

        expect(isSameSong(localSongIdentity(localEntry), onlineSongIdentity(studioOnline))).toBe(true);
        expect(isSameSong(localSongIdentity(localEntry), onlineSongIdentity(liveOnline))).toBe(false);
    });
});
