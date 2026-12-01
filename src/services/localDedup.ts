import type { LocalSong } from '../types';
import { isSameSong, localSongIdentity, localSongIdentityKey } from '../utils/songIdentity';

// src/services/localDedup.ts
// 本地乐库去重：按 songIdentity 的同一首口径分组，每组挑一条保留，其余是要清理的重复项。
// 纯计算，不碰数据库和文件；「保留谁」用可解释的偏好（有封面/有歌词/文件大/时间早），
// 保证相同输入给出相同结果，界面可预览、用户可改选。
//
// 歌名 + 首位歌手只是粗分组：现场版和录音室版歌名、主唱都一样，粗键分不开。
// 组内再用 isSameSong 按「歌手人数 + 时长」聚一次，另一版本单独成组、不会互相清理。

export interface DedupGroup {
    /** 身份键，也作为 react key。 */
    key: string;
    /** 展示名：第一首的标题 + 歌手。 */
    title: string;
    artist: string;
    /** 全组（含保留项），按推荐顺序：第一个是默认保留。 */
    songs: LocalSong[];
    /** 默认保留的 id。 */
    keepId: string;
    /** 默认要清理的 id。 */
    removeIds: string[];
}

const scoreOf = (song: LocalSong): number => (
    (song.localCoverAssetId ? 8 : 0)
    + (song.matchedLyrics?.lines.length || song.hasLocalLyrics ? 4 : 0)
    + (song.libraryOrigin === 'download' ? 2 : 0)
    + (song.fileSize > 0 ? 1 : 0)
);

/**
 * 保留项偏好：元数据齐全（有封面/歌词）> 下载入库 > 文件大 > 入库早。
 * 用 addedAt 兜底，避免并列时顺序随机。
 */
const compareForKeep = (left: LocalSong, right: LocalSong): number => {
    const difference = scoreOf(right) - scoreOf(left);
    if (difference !== 0) return difference;
    if (right.fileSize !== left.fileSize) return right.fileSize - left.fileSize;
    return left.addedAt - right.addedAt;
};

/** 粗键相同的歌再按「同一个版本」聚簇：并查集做传递闭包，三条互相两两相容时仍归一组。 */
const clustersOfSameVersion = (songs: LocalSong[]): LocalSong[][] => {
    const identities = songs.map(song => localSongIdentity(song));
    const roots = songs.map((_, index) => index);
    const find = (index: number): number => {
        if (roots[index] === index) return index;
        const root = find(roots[index]);
        roots[index] = root;
        return root;
    };

    for (let left = 0; left < songs.length; left += 1) {
        for (let right = left + 1; right < songs.length; right += 1) {
            if (!isSameSong(identities[left], identities[right])) continue;
            const leftRoot = find(left);
            const rightRoot = find(right);
            if (leftRoot !== rightRoot) roots[rightRoot] = leftRoot;
        }
    }

    const clusters = new Map<number, LocalSong[]>();
    songs.forEach((song, index) => {
        const root = find(index);
        const cluster = clusters.get(root);
        if (cluster) cluster.push(song);
        else clusters.set(root, [song]);
    });
    return [...clusters.values()];
};

export const buildDedupGroups = (songs: readonly LocalSong[]): DedupGroup[] => {
    const byKey = new Map<string, LocalSong[]>();
    songs.forEach(song => {
        const key = localSongIdentityKey(song);
        if (!key) return;
        const list = byKey.get(key);
        if (list) list.push(song);
        else byKey.set(key, [song]);
    });

    const groups: DedupGroup[] = [];
    byKey.forEach((list, key) => {
        clustersOfSameVersion(list).forEach(cluster => {
            if (cluster.length < 2) return;
            const ordered = [...cluster].sort(compareForKeep);
            const keep = ordered[0];
            groups.push({
                // 同一个粗键可能拆成几组（现场版、录音室版各一组），组键带上保留项才唯一。
                key: `${key}\u0000${keep.id}`,
                title: keep.title || keep.importedMetadata.title || '',
                artist: (keep.importedMetadata.artistNames[0] || keep.onlineMetadata?.artists[0]?.name || ''),
                songs: ordered,
                keepId: keep.id,
                removeIds: ordered.slice(1).map(song => song.id),
            });
        });
    });
    return groups.sort((left, right) => left.title.localeCompare(right.title, 'zh-CN'));
};

/** 所有重复项里默认会被清理的条数。 */
export const countDedupRemovals = (groups: readonly DedupGroup[]): number => (
    groups.reduce((total, group) => total + group.removeIds.length, 0)
);
