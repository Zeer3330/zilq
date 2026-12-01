// src/components/local-library-manager/localFileMutations.ts
// 本地曲库管理器的物理文件操作：重命名、在同根内换文件夹、删除。
// 只走 File System Access API 的持久化目录句柄——句柄本身就限定在用户当初授权的导入根目录里，
// 渲染层拿不到绝对路径，也就无法越界操作。下载入库的歌（filePath 是绝对路径、没有句柄）不做物理操作，
// 由调用方拒绝并提示；它们仍可从曲库索引里移除。
// 每次变更都同步 sidecar 歌词文件和导入快照，保证自动扫描（默认开启）不会把改名的歌词当丢失、
// 把删掉的音频当新文件重新导入。纯函数校验与句柄 IO 分开；校验部分好测。

import { getDirHandles, getLocalLibrarySnapshot } from '../../services/db';
import type { LocalSong } from '../../types';
import { sidecarsOf, syncSnapshotForMutation } from './localFileMutationSync';

/** File System Access API 的 move() 已在 Chromium 111+/Electron 43 可用，但 TS lib 尚未收录。 */
type MovableFileHandle = FileSystemFileHandle & {
    move: (destination: string | FileSystemDirectoryHandle, newName?: string) => Promise<void>;
};

/** 允许物理操作的扩展名（和其它地方的文件扫描口径一致）。 */
export const MUTABLE_AUDIO_EXTENSIONS = [
    'mp3', 'flac', 'm4a', 'aac', 'ogg', 'opus', 'wav', 'wma', 'ape', 'mpc', 'aiff', 'alac',
] as const;

export type FileMutationFailure =
    | 'no-handle'
    | 'invalid-name'
    | 'invalid-path'
    | 'bad-extension'
    | 'already-exists'
    | 'io-error'
    | 'permission-denied';

export type FileMutationResult<T = LocalSong> =
    | { ok: true; song: T }
    | { ok: false; reason: FileMutationFailure };

const hasAllowedExtension = (name: string): boolean => {
    const dot = name.lastIndexOf('.');
    if (dot < 0) return false;
    const ext = name.slice(dot + 1).toLowerCase();
    return (MUTABLE_AUDIO_EXTENSIONS as readonly string[]).includes(ext);
};

/** Windows 保留字符 + 点/空格结尾（文件管理器改名同样禁这些）。 */
export const isValidAudioFileName = (name: string): boolean => {
    if (!name || name.length > 255) return false;
    if (name === '.' || name === '..') return false;
    if (/[<>:"/\\|?*\u0000-\u001F]/.test(name)) return false;
    if (/[. ]$/.test(name)) return false;
    return hasAllowedExtension(name);
};

/** 目标子目录（相对根目录，'/' 分隔）；空串表示根目录。拒绝 '..'、绝对路径、反斜杠与非法段。 */
export const isValidRelativeDir = (dir: string): boolean => {
    if (dir === '') return true;
    if (dir.startsWith('/') || /^[A-Za-z]:/.test(dir) || dir.includes('\\')) return false;
    const segments = dir.split('/');
    return segments.every(segment => segment.length > 0 && segment !== '.' && segment !== '..' && !/[<>:"|?*\u0000-\u001F]/.test(segment));
};

/** 绝对路径（下载入库的歌）没有目录句柄，不能做物理操作。 */
export const isAbsolutePath = (path: string): boolean => /^[A-Za-z]:/.test(path) || path.startsWith('/');

/** 把导入歌的 filePath 规范成相对根目录的路径；下载歌（绝对路径）返回 null。 */
export const relativePathOf = (song: LocalSong): string | null => {
    const path = song.filePath || '';
    if (!path || isAbsolutePath(path)) return null;
    return path;
};

type HandleContext = {
    root: FileSystemDirectoryHandle;
    dirSegments: string[];
    fileName: string;
    rootName: string;
};

/** 定位歌曲所在的目录句柄与文件名。需要 readwrite 权限；拿不到返回 null。 */
const locate = async (song: LocalSong): Promise<HandleContext | null> => {
    const relative = relativePathOf(song);
    if (!relative) return null; // 下载歌：绝对路径，无句柄
    const segments = relative.split('/').filter(Boolean);
    if (segments.length === 0) return null;
    const rootName = segments[0];
    const dirHandles = await getDirHandles();
    if (!(rootName in dirHandles)) return null;
    const root = dirHandles[rootName];

    const permissionAware = root as FileSystemDirectoryHandle & {
        queryPermission?: (d: { mode: 'readwrite' }) => Promise<PermissionState>;
        requestPermission?: (d: { mode: 'readwrite' }) => Promise<PermissionState>;
    };
    let permission = await permissionAware.queryPermission?.({ mode: 'readwrite' });
    if (permission !== 'granted') permission = await permissionAware.requestPermission?.({ mode: 'readwrite' });
    if (permission !== 'granted') return null;

    return { root, rootName, dirSegments: segments.slice(1, -1), fileName: segments[segments.length - 1] };
};

/** 逐段走到目录句柄。filename 可选：给了就顺带取文件句柄。 */
const walkDir = async (root: FileSystemDirectoryHandle, segments: string[], create = false): Promise<FileSystemDirectoryHandle> => {
    let dir = root;
    for (const segment of segments) dir = await dir.getDirectoryHandle(segment, { create });
    return dir;
};

/** 判断目标（相对根目录完整路径）是否已存在文件。 */
const pathExists = async (root: FileSystemDirectoryHandle, path: string): Promise<boolean> => {
    const segments = path.split('/').filter(Boolean);
    if (segments.length === 0) return false;
    try {
        let dir = root;
        for (const segment of segments.slice(0, -1)) dir = await dir.getDirectoryHandle(segment);
        await dir.getFileHandle(segments[segments.length - 1]);
        return true;
    } catch (error) {
        if ((error as { name?: string }).name === 'NotFoundError') return false;
        throw error;
    }
};

/** 取 sidecar 歌词文件的句柄并按同样映射改名/移动，返回快照变更项。失败不阻断音频操作。 */
const moveSidecars = async (
    ctx: HandleContext,
    sidecars: string[],
    targetDirSegments: string[],
    renameFile: (fileName: string) => string,
): Promise<{ from: string; to: string }[]> => {
    const changes: { from: string; to: string }[] = [];
    const sourceDir = await walkDir(ctx.root, ctx.dirSegments);
    const destDir = await walkDir(ctx.root, targetDirSegments, true);
    for (const sidecar of sidecars) {
        const segments = sidecar.split('/').filter(Boolean);
        const name = segments[segments.length - 1];
        const newName = renameFile(name);
        try {
            await ((await sourceDir.getFileHandle(name)) as MovableFileHandle).move(destDir, newName);
            // 快照里的 relativePath 含根目录名，变更项要保持同一口径。
            changes.push({ from: sidecar, to: [ctx.rootName, ...targetDirSegments, newName].join('/') });
        } catch (error) {
            console.warn('[LocalFileMutation] sidecar move failed, kept as-is', name, error);
        }
    }
    return changes;
};

/** 同目录内改名。新名字必须合法且不能覆盖同名文件；sidecar 歌词一起改名。 */
export const renameLocalSongFile = async (song: LocalSong, newName: string): Promise<FileMutationResult> => {
    if (!isValidAudioFileName(newName)) return { ok: false, reason: 'bad-extension' };
    if (isAbsolutePath(song.filePath || '')) return { ok: false, reason: 'no-handle' };
    const ctx = await locate(song);
    if (!ctx) return { ok: false, reason: 'permission-denied' };
    if (newName === ctx.fileName) return { ok: true, song };

    const from = [ctx.rootName, ...ctx.dirSegments, ctx.fileName].join('/');
    const targetRelative = [...ctx.dirSegments, newName].join('/'); // 相对根目录（给句柄用）
    const targetSnapshot = [ctx.rootName, targetRelative].join('/'); // 含根名（给快照/song 用）
    if (await pathExists(ctx.root, targetRelative)) return { ok: false, reason: 'already-exists' };

    try {
        const snapshot = await getLocalLibrarySnapshot(ctx.rootName);
        const sidecars = snapshot ? sidecarsOf(snapshot.tree, from) : [];
        const base = ctx.fileName.replace(/\.[^./]+$/, '');
        const newBase = newName.replace(/\.[^./]+$/, '');
        const sidecarChanges = await moveSidecars(ctx, sidecars, ctx.dirSegments, name => name.replace(base, newBase));
        await (await walkDir(ctx.root, ctx.dirSegments)).getFileHandle(ctx.fileName).then(handle => (handle as MovableFileHandle).move(newName));

        await syncSnapshotForMutation(ctx.rootName, [
            { from, to: targetSnapshot },
            ...sidecarChanges.map(change => ({ from: change.from, to: change.to })),
        ]);

        const updated: LocalSong = {
            ...song,
            fileName: newName,
            filePath: targetSnapshot,
            fileSignature: undefined,
        };
        return { ok: true, song: updated };
    } catch (error) {
        console.warn('[LocalFileMutation] rename failed', error);
        return { ok: false, reason: 'io-error' };
    }
};

/**
 * 在同根目录内把歌曲移到另一个子目录。targetDir 是相对根目录的路径（'' = 根），不含根名。
 * 跨导入根目录的移动不支持（不同句柄体系且会破坏身份），调用方可删除后在目标根重新导入。
 */
export const moveLocalSongFile = async (song: LocalSong, targetDir: string): Promise<FileMutationResult> => {
    if (!isValidRelativeDir(targetDir)) return { ok: false, reason: 'invalid-path' };
    if (isAbsolutePath(song.filePath || '')) return { ok: false, reason: 'no-handle' };
    const ctx = await locate(song);
    if (!ctx) return { ok: false, reason: 'permission-denied' };
    const sourceDir = ctx.dirSegments.join('/');
    if (sourceDir === targetDir) return { ok: true, song };

    const from = [ctx.rootName, ...ctx.dirSegments, ctx.fileName].join('/');
    const targetSegments = targetDir.split('/').filter(Boolean);
    const target = [...targetSegments, ctx.fileName].join('/');
    if (await pathExists(ctx.root, target)) return { ok: false, reason: 'already-exists' };

    try {
        const snapshot = await getLocalLibrarySnapshot(ctx.rootName);
        const sidecars = snapshot ? sidecarsOf(snapshot.tree, from) : [];
        const sidecarChanges = await moveSidecars(ctx, sidecars, targetSegments, name => name);

        const dest = await walkDir(ctx.root, targetSegments, true);
        const source = await walkDir(ctx.root, ctx.dirSegments);
        await ((await source.getFileHandle(ctx.fileName)) as MovableFileHandle).move(dest);

        await syncSnapshotForMutation(ctx.rootName, [
            { from, to: [ctx.rootName, target].join('/') },
            ...sidecarChanges.map(change => ({ from: change.from, to: change.to })),
        ]);

        const updated: LocalSong = {
            ...song,
            filePath: [ctx.rootName, ...targetSegments, ctx.fileName].join('/'),
            // folderName 口径与导入一致：相对根目录的完整目录路径（含根名），不是叶子名。
            folderName: [ctx.rootName, ...targetSegments].join('/'),
            fileSignature: undefined,
        };
        return { ok: true, song: updated };
    } catch (error) {
        console.warn('[LocalFileMutation] move failed', error);
        return { ok: false, reason: 'io-error' };
    }
};

/** 物理删除歌曲文件及其 sidecar 歌词；同步快照，避免自动扫描把它当新文件重新导入。 */
export const deleteLocalSongFile = async (song: LocalSong): Promise<{ ok: boolean; reason?: FileMutationFailure }> => {
    if (isAbsolutePath(song.filePath || '')) return { ok: false, reason: 'no-handle' };
    const ctx = await locate(song);
    if (!ctx) return { ok: false, reason: 'permission-denied' };
    const from = [ctx.rootName, ...ctx.dirSegments, ctx.fileName].join('/');
    try {
        const snapshot = await getLocalLibrarySnapshot(ctx.rootName);
        const sidecars = snapshot ? sidecarsOf(snapshot.tree, from) : [];
        const dir = await walkDir(ctx.root, ctx.dirSegments);
        for (const sidecar of sidecars) {
            const name = sidecar.split('/').pop();
            if (!name) continue;
            try { await dir.removeEntry(name); } catch (error) { console.warn('[LocalFileMutation] sidecar delete failed', name, error); }
        }
        await dir.removeEntry(ctx.fileName);
        await syncSnapshotForMutation(ctx.rootName, [
            { from, to: null },
            ...sidecars.map(path => ({ from: path, to: null })),
        ]);
        return { ok: true };
    } catch (error) {
        console.warn('[LocalFileMutation] delete failed', error);
        return { ok: false, reason: 'io-error' };
    }
};
