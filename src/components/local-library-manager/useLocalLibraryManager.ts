// src/components/local-library-manager/useLocalLibraryManager.ts
// 管理器的状态与动作：查询（搜索/分类/筛选/排序）、选中、增删改查。数据从 localSongs 来，
// 变更经 service 落库并通知刷新；物理文件操作走 localFileMutations（授权目录句柄内）。

import { useCallback, useMemo, useState } from 'react';
import type { LocalSong } from '../../types';
import { LOCAL_MUSIC_UPDATED_EVENT } from '../../services/localMusicService';
import {
    deleteLocalSong as dbDeleteLocalSong,
    saveLocalSong,
} from '../../services/db';
import {
    buildCategories,
    queryLibrary,
    DEFAULT_QUERY,
    type LibraryQuery,
    type LibraryCategoryItem,
} from './localLibraryManagerModel';
import {
    deleteLocalSongFile,
    isAbsolutePath,
    moveLocalSongFile,
    renameLocalSongFile,
    type FileMutationFailure,
} from './localFileMutations';
import { removeFromSnapshot } from './localFileMutationSync';

// src/components/local-library-manager/useLocalLibraryManager.ts
// 只服务这个管理器：查询状态、选中集合、重命名/移动/删除动作都在这里，界面组件只渲染结果。

export type ManagerNotice = { kind: 'info' | 'error' | 'success'; text: string };

const FAILURE_TEXT_KEY: Record<FileMutationFailure, string> = {
    'no-handle': 'localManager.failureNoHandle',
    'invalid-name': 'localManager.failureInvalidName',
    'invalid-path': 'localManager.failureInvalidPath',
    'bad-extension': 'localManager.failureBadExtension',
    'already-exists': 'localManager.failureAlreadyExists',
    'io-error': 'localManager.failureIoError',
    'permission-denied': 'localManager.failurePermission',
};

export const useLocalLibraryManager = (
    songs: readonly LocalSong[],
    labels: { allLabel: string; downloadsLabel: string; foldersLabel: string; artistsLabel: string; albumsLabel: string },
    failureText: (key: string) => string,
) => {
    const [query, setQuery] = useState<LibraryQuery>(DEFAULT_QUERY);
    const [selected, setSelected] = useState<Set<string>>(new Set());
    const [notice, setNotice] = useState<ManagerNotice | null>(null);
    const [busy, setBusy] = useState(false);

    const categories = useMemo<LibraryCategoryItem[]>(() => buildCategories(songs, labels), [songs, labels]);
    const visible = useMemo(() => queryLibrary(songs, query), [songs, query]);

    const notifyUpdated = useCallback(() => {
        window.dispatchEvent(new Event(LOCAL_MUSIC_UPDATED_EVENT));
    }, []);

    const toggleSelected = useCallback((id: string) => {
        setSelected(prev => {
            const next = new Set(prev);
            if (next.has(id)) next.delete(id);
            else next.add(id);
            return next;
        });
    }, []);

    const selectAll = useCallback(() => {
        setSelected(prev => (prev.size === visible.length ? new Set() : new Set(visible.map(song => song.id))));
    }, [visible]);

    const rename = useCallback(async (song: LocalSong, newName: string): Promise<boolean> => {
        setBusy(true);
        try {
            const result = await renameLocalSongFile(song, newName.trim());
            if (!result.ok) {
                setNotice({ kind: 'error', text: failureText(FAILURE_TEXT_KEY[result.reason]) });
                return false;
            }
            await saveLocalSong(result.song);
            notifyUpdated();
            setNotice({ kind: 'success', text: failureText('localManager.renamed') });
            return true;
        } finally {
            setBusy(false);
        }
    }, [failureText, notifyUpdated]);

    const move = useCallback(async (song: LocalSong, targetDir: string): Promise<boolean> => {
        setBusy(true);
        try {
            const result = await moveLocalSongFile(song, targetDir.trim());
            if (!result.ok) {
                setNotice({ kind: 'error', text: failureText(FAILURE_TEXT_KEY[result.reason]) });
                return false;
            }
            await saveLocalSong(result.song);
            notifyUpdated();
            setNotice({ kind: 'success', text: failureText('localManager.moved') });
            return true;
        } finally {
            setBusy(false);
        }
    }, [failureText, notifyUpdated]);

    const remove = useCallback(async (songsToRemove: LocalSong[], alsoDeleteFile: boolean): Promise<boolean> => {
        if (songsToRemove.length === 0) return false;
        setBusy(true);
        let fileFailures = 0;
        try {
            for (const song of songsToRemove) {
                const isImported = Boolean(song.filePath) && !isAbsolutePath(song.filePath || '');
                if (alsoDeleteFile) {
                    const fileResult = await deleteLocalSongFile(song);
                    if (!fileResult.ok) {
                        fileFailures += 1;
                        // 物理删除失败（无权限/占用）但库记录仍要删：此时必须抹掉快照，
                        // 否则磁盘上还在的文件会被自动扫描当新歌重新导入（新 ID、丢手工匹配）。
                        if (isImported) await removeFromSnapshot(song.filePath.split('/')[0], song.filePath);
                    }
                } else if (isImported) {
                    // 只从曲库移除导入歌：磁盘文件留着，但从快照抹掉，防止重扫复活。
                    await removeFromSnapshot(song.filePath.split('/')[0], song.filePath);
                }
                await dbDeleteLocalSong(song.id);
            }
            notifyUpdated();
            setSelected(new Set());
            if (fileFailures > 0) {
                setNotice({ kind: 'error', text: failureText('localManager.fileDeletePartial').replace('{{count}}', String(fileFailures)) });
            } else {
                setNotice({ kind: 'success', text: failureText('localManager.removed') });
            }
            return fileFailures === 0;
        } finally {
            setBusy(false);
        }
    }, [failureText, notifyUpdated]);

    return {
        query,
        setQuery,
        categories,
        visible,
        selected,
        toggleSelected,
        selectAll,
        notice,
        setNotice,
        busy,
        rename,
        move,
        remove,
    };
};
