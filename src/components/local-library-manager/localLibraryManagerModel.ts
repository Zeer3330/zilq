// src/components/local-library-manager/localLibraryManagerModel.ts
// 本地乐库管理器的纯逻辑：分类导航、搜索、筛选与排序。都是无副作用的纯函数，便于单测。
// 数据只用 LocalSong 与目录快照，不碰界面状态。

import type { LocalSong } from '../../types';

// src/components/local-library-manager/localLibraryManagerModel.ts
// 一个功能的代码放在一起：分类/搜索/筛选/排序的规则集中在这里，界面组件只消费结果。

/** 左侧分类导航的种类。 */
export type LibraryCategory = 'all' | `folder:${string}` | `artist:${string}` | `album:${string}` | 'downloads';

export type LibrarySortKey = 'title' | 'artist' | 'album' | 'fileName' | 'addedAt' | 'duration';
export type SortDirection = 'asc' | 'desc';

export interface LibraryQuery {
    /** 搜索词：匹配标题、歌手、专辑、文件名、所在文件夹。 */
    search: string;
    category: LibraryCategory;
    sortKey: LibrarySortKey;
    direction: SortDirection;
    /** 按入库来源筛：undefined = 全部。 */
    origin?: 'download' | 'import';
}

export const DEFAULT_QUERY: LibraryQuery = {
    search: '',
    category: 'all',
    sortKey: 'title',
    direction: 'asc',
};

/** 从歌里取用于搜索的候选文本，统一小写。 */
const searchableText = (song: LocalSong): string => {
    const artists = song.onlineMetadata?.artists.map(a => a.name).join(' ') || '';
    return [
        song.title,
        song.fileName,
        song.onlineMetadata?.title || '',
        song.onlineMetadata?.album?.name || '',
        song.folderName || '',
        artists,
    ].join(' ').toLowerCase();
};

/** 搜索词支持空格分词，所有词都要命中（AND）。 */
export const matchesSearch = (song: LocalSong, search: string): boolean => {
    const words = search.trim().toLowerCase().split(/\s+/).filter(Boolean);
    if (words.length === 0) return true;
    const text = searchableText(song);
    return words.every(word => text.includes(word));
};

/** 分类匹配。folder 用 folderName（不含根），artist/album 用 onlineMetadata（无元数据时用导入快照）。 */
export const matchesCategory = (song: LocalSong, category: LibraryCategory): boolean => {
    if (category === 'all') return true;
    if (category === 'downloads') return song.libraryOrigin === 'download';
    if (category.startsWith('folder:')) {
        const name = category.slice('folder:'.length);
        return (song.folderName || '') === name;
    }
    const artist = song.onlineMetadata?.artists.map(a => a.name).join('、')
        || song.importedMetadata.artistNames.join('、') || '';
    const album = song.onlineMetadata?.album?.name || song.importedMetadata.albumName || '';
    if (category.startsWith('artist:')) return artist.includes(category.slice('artist:'.length));
    if (category.startsWith('album:')) return album === category.slice('album:'.length);
    return true;
};

const sortValue = (song: LocalSong, key: LibrarySortKey): string | number => {
    switch (key) {
        case 'title': return (song.title || song.fileName).toLowerCase();
        case 'artist': return (song.onlineMetadata?.artists[0]?.name || song.importedMetadata.artistNames[0] || '').toLowerCase();
        case 'album': return (song.onlineMetadata?.album?.name || song.importedMetadata.albumName || '').toLowerCase();
        case 'fileName': return song.fileName.toLowerCase();
        case 'addedAt': return song.addedAt || 0;
        case 'duration': return song.duration || 0;
    }
};

/** 应用搜索、分类、来源筛选与排序，返回新的数组（不改入参）。 */
export const queryLibrary = (songs: readonly LocalSong[], query: LibraryQuery): LocalSong[] => {
    const filtered = songs.filter(song =>
        matchesSearch(song, query.search)
        && matchesCategory(song, query.category)
        && (query.origin === undefined || song.libraryOrigin === query.origin),
    );
    const factor = query.direction === 'asc' ? 1 : -1;
    return filtered.sort((a, b) => {
        const av = sortValue(a, query.sortKey);
        const bv = sortValue(b, query.sortKey);
        const cmp = typeof av === 'number' && typeof bv === 'number'
            ? av - bv
            : String(av).localeCompare(String(bv), 'zh-CN');
        return cmp * factor;
    });
};

export type LibraryCategoryItem =
    | { kind: 'item'; key: LibraryCategory; label: string; count: number }
    | { kind: 'heading'; label: string };

/** 按类别聚合出左侧导航。all 与 downloads 固定在前，其余按数量降序，最多各 40 项。 */
export interface CategoryBuildOptions {
    allLabel: string;
    downloadsLabel: string;
    foldersLabel: string;
    artistsLabel: string;
    albumsLabel: string;
}

export const buildCategories = (songs: readonly LocalSong[], labels: CategoryBuildOptions): LibraryCategoryItem[] => {
    const folders = new Map<string, number>();
    const artists = new Map<string, number>();
    const albums = new Map<string, number>();
    let downloads = 0;
    for (const song of songs) {
        if (song.libraryOrigin === 'download') downloads += 1;
        if (song.folderName) folders.set(song.folderName, (folders.get(song.folderName) || 0) + 1);
        const artist = song.onlineMetadata?.artists[0]?.name || song.importedMetadata.artistNames[0];
        if (artist) artists.set(artist, (artists.get(artist) || 0) + 1);
        const album = song.onlineMetadata?.album?.name || song.importedMetadata.albumName;
        if (album) albums.set(album, (albums.get(album) || 0) + 1);
    }
    const group = (map: Map<string, number>, prefix: 'folder' | 'artist' | 'album'): LibraryCategoryItem[] =>
        [...map.entries()]
            .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'zh-CN'))
            .slice(0, 40)
            .map(([name, count]) => ({ kind: 'item' as const, key: `${prefix}:${name}` as LibraryCategory, label: name, count }));

    return [
        { kind: 'item', key: 'all', label: labels.allLabel, count: songs.length },
        { kind: 'item', key: 'downloads', label: labels.downloadsLabel, count: downloads },
        { kind: 'heading', label: labels.foldersLabel },
        ...group(folders, 'folder'),
        { kind: 'heading', label: labels.artistsLabel },
        ...group(artists, 'artist'),
        { kind: 'heading', label: labels.albumsLabel },
        ...group(albums, 'album'),
    ];
};

