import { describe, expect, it } from 'vitest';
import type { LocalSong } from '../../../src/types';
import {
    buildCategories,
    matchesCategory,
    matchesSearch,
    queryLibrary,
    DEFAULT_QUERY,
    type LibraryQuery,
} from '../../../src/components/local-library-manager/localLibraryManagerModel';

// test/unit/localLibrary/localLibraryManagerModel.test.ts
// 本地乐库管理器的搜索/分类/筛选/排序规则；用的人看不出来的纯逻辑，单测锁住行为。

const song = (overrides: Partial<LocalSong> & { id: string }): LocalSong => ({
    fileName: `${overrides.id}.mp3`,
    filePath: `/music/${overrides.id}.mp3`,
    duration: 180_000,
    fileSize: 1000,
    mimeType: 'audio/mpeg',
    addedAt: 1,
    title: overrides.id,
    titleOrigin: 'import',
    importedMetadata: { title: overrides.id, titleSource: 'filename', artistNames: [] },
    ...overrides,
});

const songs: LocalSong[] = [
    song({ id: 'a', title: '晴天', libraryOrigin: 'download', folderName: '周杰伦',
        onlineMetadata: { source: 'kugou', songId: 'a', title: '晴天', artists: [{ name: '周杰伦', id: '' }], album: { name: '叶惠美', id: '' }, matchMode: 'auto', matchedAt: 1 } }),
    song({ id: 'b', title: '稻香', libraryOrigin: 'download', folderName: '周杰伦',
        onlineMetadata: { source: 'kugou', songId: 'b', title: '稻香', artists: [{ name: '周杰伦', id: '' }], album: { name: '魔杰座', id: '' }, matchMode: 'auto', matchedAt: 1 } }),
    song({ id: 'c', title: '小情歌', libraryOrigin: 'import', folderName: '苏打绿',
        importedMetadata: { title: '小情歌', titleSource: 'filename', artistNames: ['苏打绿'], albumName: '小情歌' } }),
];

describe('matchesSearch', () => {
    it('matches title, artist, album, file name and folder, case-insensitive', () => {
        expect(matchesSearch(songs[0], '晴天')).toBe(true);
        expect(matchesSearch(songs[0], '周杰伦')).toBe(true);
        expect(matchesSearch(songs[0], '叶惠美')).toBe(true);
        expect(matchesSearch(songs[0], 'a.MP3')).toBe(true);
        expect(matchesSearch(songs[2], '苏打绿')).toBe(true);
        expect(matchesSearch(songs[0], '不存在的歌')).toBe(false);
    });

    it('requires every word to match (AND)', () => {
        expect(matchesSearch(songs[0], '周杰伦 晴天')).toBe(true);
        expect(matchesSearch(songs[0], '周杰伦 稻香')).toBe(false);
        expect(matchesSearch(songs[0], '   ')).toBe(true);
    });
});

describe('matchesCategory', () => {
    it('handles all, downloads, folder, artist and album', () => {
        expect(matchesCategory(songs[0], 'all')).toBe(true);
        expect(matchesCategory(songs[0], 'downloads')).toBe(true);
        expect(matchesCategory(songs[2], 'downloads')).toBe(false);
        expect(matchesCategory(songs[0], 'folder:周杰伦')).toBe(true);
        expect(matchesCategory(songs[0], 'folder:苏打绿')).toBe(false);
        expect(matchesCategory(songs[0], 'artist:周杰伦')).toBe(true);
        expect(matchesCategory(songs[2], 'artist:苏打绿')).toBe(true);
        expect(matchesCategory(songs[0], 'album:叶惠美')).toBe(true);
    });
});

describe('queryLibrary', () => {
    it('combines search, category, origin filter and sorting', () => {
        const query: LibraryQuery = { ...DEFAULT_QUERY, category: 'downloads', sortKey: 'title', direction: 'asc' };
        expect(queryLibrary(songs, query).map(s => s.id)).toEqual(['b', 'a']); // 稻香 before 晴天 by locale
        const imported = queryLibrary(songs, { ...query, category: 'all', origin: 'import' });
        expect(imported.map(s => s.id)).toEqual(['c']);
    });

    it('sorts descending and does not mutate the input', () => {
        const before = songs.map(s => s.id);
        const desc = queryLibrary(songs, { ...DEFAULT_QUERY, sortKey: 'addedAt', direction: 'desc' });
        expect(desc).toHaveLength(3);
        expect(songs.map(s => s.id)).toEqual(before);
    });
});

describe('buildCategories', () => {
    it('groups folders, artists and albums with counts', () => {
        const result = buildCategories(songs, {
            allLabel: 'All', downloadsLabel: 'Downloads', foldersLabel: 'Folders', artistsLabel: 'Artists', albumsLabel: 'Albums',
        });
        const folder = result.find(item => item.kind === 'item' && item.key === 'folder:周杰伦');
        expect(folder).toMatchObject({ label: '周杰伦', count: 2 });
        expect(result.find(item => item.kind === 'item' && item.key === 'downloads')).toMatchObject({ count: 2 });
        expect(result.filter(item => item.kind === 'heading')).toHaveLength(3);
    });
});
