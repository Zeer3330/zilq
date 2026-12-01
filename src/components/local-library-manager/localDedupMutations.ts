import type { LocalSong } from '../../types';
import { deleteLocalSong as dbDeleteLocalSong } from '../../services/db';
import { deleteLocalSongFile, isAbsolutePath } from './localFileMutations';
import { removeFromSnapshot } from './localFileMutationSync';
import { LOCAL_MUSIC_UPDATED_EVENT } from '../../services/localMusicService';

// src/components/local-library-manager/localDedupMutations.ts
// 执行去重：把重复歌从乐库移除，并按来源删掉磁盘文件。
// - 导入歌（相对路径 + 目录句柄）走 File System Access API，并同步导入快照，防自动重扫复活。
// - 下载入库歌（绝对路径、无句柄）走主进程回收站 IPC，可恢复。
// 文件删不掉仍移除乐库记录（和本地管理器一致），但如实回报失败条数。

export interface DedupMutationResult {
    removed: number;
    fileFailures: number;
}

const trashDownloadedFile = async (filePath: string): Promise<boolean> => {
    const bridge = (window as unknown as {
        electron?: { trashLocalAudioFile?: (path: string) => Promise<{ ok: boolean; reason?: string }> };
    }).electron;
    const trash = bridge?.trashLocalAudioFile;
    if (!trash) return false;
    try {
        const result = await trash(filePath);
        return result.ok;
    } catch {
        return false;
    }
};

export const removeDuplicateLocalSongs = async (songs: readonly LocalSong[]): Promise<DedupMutationResult> => {
    let fileFailures = 0;
    for (const song of songs) {
        const isImported = Boolean(song.filePath) && !isAbsolutePath(song.filePath);
        if (isImported) {
            const result = await deleteLocalSongFile(song);
            if (!result.ok) {
                fileFailures += 1;
                // 文件删不掉也要抹掉快照，否则自动扫描会把磁盘上的歌当新歌重新导入。
                await removeFromSnapshot(song.filePath.split('/')[0], song.filePath);
            }
        } else if (song.filePath) {
            if (!(await trashDownloadedFile(song.filePath))) fileFailures += 1;
        }
        await dbDeleteLocalSong(song.id);
    }
    window.dispatchEvent(new Event(LOCAL_MUSIC_UPDATED_EVENT));
    return { removed: songs.length, fileFailures };
};
