// src/components/local-library-manager/localFileMutationSync.ts
// 物理文件操作后的两处同步：sidecar 歌词文件跟着音频一起改名/移动/删除；导入快照的文件清单同步，
// 避免自动扫描（默认开启）把已改名的歌词当成丢掉、把已删除的音频当成新文件重新导入。
// 只处理同一导入根目录内的文件，路径都是相对根目录（'/' 分隔）。

import { getLocalLibrarySnapshot, saveLocalLibrarySnapshot } from '../../services/db';
import type { LocalLibrarySnapshot, LocalLibrarySnapshotNode } from '../../types';

// src/components/local-library-manager/localFileMutationSync.ts
// 纯逻辑（快照树改写、歌词 base 换算）与句柄 IO 分开放；快照树改写可单测。

/** sidecar 歌词扩展名，与 localMusicService 的 KNOWN_LYRIC 口径一致。 */
const LYRIC_SUFFIXES = ['.lrc', '.vtt', '.ttml', '.qrc', '.yrc', '.krc', '.fia'];
const TRANSLATION_SUFFIX_RE = /\.t\.(lrc|vtt)$/i;

/** 音频去掉扩展名后的 base path（相对根目录，含目录段）。 */
export const audioBaseOf = (relativePath: string): string => relativePath.replace(/\.[^./]+$/, '');

/**
 * 歌词文件去掉歌词后缀、再去掉可能的音频后缀后的 base path；非歌词文件返回 null。
 * 与 localMusicService 的 getSidecarLyricBasePath 同口径：既支持 `晴天.lrc`，也支持 `晴天.mp3.lrc`
 * （后者去掉 `.lrc` 后还带 `.mp3`，必须再裁一次才能和 audioBaseOf 对上）。
 */
export const lyricBaseOf = (relativePath: string): string | null => {
    const lower = relativePath.toLowerCase();
    const isTranslation = TRANSLATION_SUFFIX_RE.test(lower);
    const matched = isTranslation
        ? relativePath.match(TRANSLATION_SUFFIX_RE)
        : LYRIC_SUFFIXES.find(suffix => lower.endsWith(suffix));
    let withoutLyric: string;
    if (isTranslation && matched) withoutLyric = relativePath.slice(0, -matched[0].length);
    else if (!isTranslation && typeof matched === 'string') withoutLyric = relativePath.slice(0, -matched.length);
    else return null;
    return audioBaseOf(withoutLyric);
};

/** 快照树里所有文件的 relativePath（递归）。 */
export const snapshotFilePaths = (tree: LocalLibrarySnapshotNode): string[] => {
    const out: string[] = [];
    const walk = (node: LocalLibrarySnapshotNode) => {
        for (const file of node.files) out.push(file.relativePath);
        node.children.forEach(walk);
    };
    walk(tree);
    return out;
};

/** 找出与 audioRelative 同 base 的 sidecar 歌词文件（含翻译歌词），相对根目录路径。 */
export const sidecarsOf = (tree: LocalLibrarySnapshotNode, audioRelative: string): string[] => {
    const base = audioBaseOf(audioRelative);
    return snapshotFilePaths(tree).filter(path => lyricBaseOf(path) === base);
};

/** 递归改写快照树里匹配的 relativePath；返回新树，不改入参。 */
export const mapSnapshotPaths = (
    tree: LocalLibrarySnapshotNode,
    map: (path: string) => string | null, // null = 删除该条目
): LocalLibrarySnapshotNode => ({
    ...tree,
    files: tree.files
        .map(file => {
            const next = map(file.relativePath);
            return next === null ? null : { ...file, relativePath: next, name: next.split('/').pop() || file.name };
        })
        .filter((file): file is NonNullable<typeof file> => file !== null),
    children: tree.children.map(child => mapSnapshotPaths(child, map)),
});

/** 只从快照移除文件条目（含 sidecar），不动磁盘。用于「只从曲库移除」时防止重扫复活。 */
export const removeFromSnapshot = async (rootFolderName: string, audioRelative: string): Promise<void> => {
    const snapshot = await getLocalLibrarySnapshot(rootFolderName);
    if (!snapshot) return;
    const sidecars = sidecarsOf(snapshot.tree, audioRelative);
    const tree = mapSnapshotPaths(snapshot.tree, path =>
        path === audioRelative || sidecars.includes(path) ? null : path,
    );
    await saveLocalLibrarySnapshot({ ...snapshot, tree });
};

/** 把一次文件变更（重命名/移动/删除）连同其 sidecar 歌词写回快照。 */
export const syncSnapshotForMutation = async (
    rootFolderName: string,
    change: { from: string; to: string | null }[],
): Promise<void> => {
    const snapshot = await getLocalLibrarySnapshot(rootFolderName);
    if (!snapshot) return;
    const renamed = new Map(change.filter(c => c.to !== null).map(c => [c.from, c.to as string]));
    const removed = new Set(change.filter(c => c.to === null).map(c => c.from));
    const tree = mapSnapshotPaths(snapshot.tree, path => (removed.has(path) ? null : renamed.get(path) ?? path));
    const next: LocalLibrarySnapshot = { ...snapshot, tree };
    await saveLocalLibrarySnapshot(next);
};
