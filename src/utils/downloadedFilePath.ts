import type { LocalSong } from '../types';

// src/utils/downloadedFilePath.ts
// 下载记录存的是绝对路径（主进程按它读文件），本地库导入存的是「根文件夹/相对路径」。
// 下载目录本身就在导入根里时，两边说的是同一个文件却对不上字符串，扫一次就会多出一首一样的歌。
// 这里把两边都归一成「去掉盘符的尾部路径」来认同一文件。

const DRIVE_PREFIX = /^[A-Za-z]:[\\/]/;

/** 形如 F:\Music\a.flac 或 \\nas\share\a.flac 的磁盘路径。 */
export const isAbsoluteDiskPath = (path: string): boolean => (
    DRIVE_PREFIX.test(path) || path.startsWith('\\\\')
);

/** 归一成可作索引键的尾部路径：F:\Music\A\b.flac 和 Music/A/b.flac 都是 music/a/b.flac。 */
export const downloadFileTailKey = (path: string): string => (
    path
        .replace(DRIVE_PREFIX, '')
        .replace(/\\/g, '/')
        .replace(/^\/+/, '')
        .toLowerCase()
);

/** 同一个文件两边记的大小要一致；下载进度与目录读取的口径可能差一两个字节。 */
export const isSameFileSize = (left: number | undefined, right: number | undefined): boolean => (
    typeof left === 'number'
    && typeof right === 'number'
    && left > 0
    && right > 0
    && Math.abs(left - right) <= 1
);

/**
 * 已下载的记录按尾部路径建索引，扫描时用它判断某个文件是不是已经有下载记录。
 * 只收绝对路径的下载记录：导入记录本来就是相对路径，扫描自己管着。
 */
export const buildDownloadedFileIndex = (songs: readonly LocalSong[]): Map<string, LocalSong> => {
    const index = new Map<string, LocalSong>();
    for (const song of songs) {
        if (song.libraryOrigin !== 'download' || !song.filePath || !isAbsoluteDiskPath(song.filePath)) continue;
        const key = downloadFileTailKey(song.filePath);
        if (!index.has(key)) index.set(key, song);
    }
    return index;
};
