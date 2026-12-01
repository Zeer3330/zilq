import type { LocalSong, SongResult } from '../types';
import { normalizeLyricMatchText } from './lyrics/matchScore';
import { getPlaybackSourceRef } from './appPlaybackGuards';

// src/utils/songIdentity.ts
// 「同一首歌」的判定口径：歌名 + 首位歌手，忽略大小写/标点/空格/繁简，
// 歌名与歌手互换视为同一首（导入元数据颠倒时两边其实是一样的），但不同歌手、
// 不同版本（括号里的后缀）各自保留。去重与下载查重共用这一份，口径不会打架。

/**
 * 复用歌词的规范化（大小写/标点/繁简/罗马音），再去掉所有空白：身份判定不该被
 * 「Jay Chou / jaychou」这类空格差异拆开。括号版本里的文字会保留，版本各自独立。
 */
const normalizePart = (value: string | undefined | null): string => (
    normalizeLyricMatchText((value || '').trim()).replace(/\s+/gu, '')
);

/**
 * 显示名：导入歌用导入时的元数据，下载/匹配歌用 canonical title（与播放列表显示一致）。
 */
export const identityTitleOfLocalSong = (song: LocalSong): string => (
    normalizePart(song.title || song.importedMetadata.title || song.onlineMetadata?.title)
);

/** 规范化后的完整歌手阵容：判定「同一版本」时人数与名单都要对得上。 */
const identityArtistsOfLocalSong = (song: LocalSong): string[] => {
    const names = song.titleOrigin === 'import'
        ? song.importedMetadata.artistNames
        : (song.onlineMetadata?.artists.map(artist => artist.name) || song.importedMetadata.artistNames);
    return names.map(normalizePart).filter(name => name.length > 0);
};

export const identityArtistOfLocalSong = (song: LocalSong): string => (
    normalizePart(identityArtistsOfLocalSong(song)[0])
);

/**
 * 本地歌的身份键。返回 null 表示信息不足（歌名或歌手为空），不参与去重/查重。
 */
export const localSongIdentityKey = (song: LocalSong): string | null => {
    const title = identityTitleOfLocalSong(song);
    const artist = identityArtistOfLocalSong(song);
    if (!title || !artist) return null;
    return [title, artist].sort().join('\u0000');
};

/**
 * 在线歌的身份键。和本地歌用同一套规范化，让「下载的歌」能和本地库里那条对上。
 */
export const onlineSongIdentityKey = (song: SongResult): string | null => {
    const title = normalizePart(song.name);
    const artist = normalizePart(song.artists[0]?.name);
    if (!title || !artist) return null;
    return [title, artist].sort().join('\u0000');
};

// ---------------------------------------------------------------------------
// 同一首的同一个版本
// ---------------------------------------------------------------------------

/**
 * 判定用的身份：粗键之外还要有「几个人唱」和「多长」。
 * 只有歌名和首位歌手时，现场版和录音室版完全一样（歌名一致、主唱一致），
 * 去重会把其中一个当重复清掉，下载弹窗也会把另一版说成「已下载」。
 */
export interface SongIdentity {
    /** 歌名 + 首位歌手排序后的粗键；null 表示歌名或歌手缺失，不参与判定。 */
    key: string | null;
    /** 规范化后的歌手人数（0 = 歌里没写歌手）。 */
    artistCount: number;
    /** 时长（毫秒，0 = 未知）。 */
    durationMs: number;
    /** 平台内精确身份（如 kugou:028d…）；两边同一平台同一 id 就是同一条记录。 */
    platformRef: string | null;
}

/** 同名同阵容、长度差超过这个值就是另一版（现场、串烧、加长）；同曲不同编码的差别远小于它。 */
const VERSION_DURATION_TOLERANCE_MS = 3000;

/**
 * 平台内精确身份。ids 只在同一个平台内可比：酷狗的 hash、QQ 的 songmid、网易的 songId
 * 各说各的，跨平台永远对不上，所以它只能用来「证实」是同一条，不能用来否定。
 */
const platformRefOfParts = (source: string | undefined, id: string | undefined | number): string | null => {
    const provider = (source || '').trim().toLowerCase();
    const mediaId = String(id ?? '').trim().toLowerCase();
    return provider && mediaId ? `${provider}:${mediaId}` : null;
};

export const localSongIdentity = (song: LocalSong): SongIdentity => ({
    key: localSongIdentityKey(song),
    artistCount: identityArtistsOfLocalSong(song).length,
    durationMs: song.duration > 0 ? song.duration : 0,
    platformRef: song.onlineMetadata
        ? platformRefOfParts(song.onlineMetadata.source, song.onlineMetadata.songId)
        : null,
});

export const onlineSongIdentity = (song: SongResult): SongIdentity => {
    const ref = getPlaybackSourceRef(song);
    return {
        key: onlineSongIdentityKey(song),
        artistCount: song.artists.map(artist => normalizePart(artist.name)).filter(name => name.length > 0).length,
        durationMs: song.durationMs > 0 ? song.durationMs : 0,
        platformRef: ref.kind === 'online' ? platformRefOfParts(ref.providerId, ref.mediaId) : null,
    };
};

/**
 * 两条记录是不是同一首的同一个版本。
 *
 * 同平台同 id 直接算同一条（最强证据，不受元数据展示差异影响）；
 * 否则看歌名 + 首位歌手，再用歌手人数与时长把「同名不同版本」分开：
 * 现场版常多一位嘉宾合唱、录音室版只有主唱，两者长度也常常不同。
 * 判定宁可判开也不误合——把另一版当重复清掉是丢数据，判开最多多一份。
 */
export const isSameSong = (left: SongIdentity, right: SongIdentity): boolean => {
    if (left.platformRef && right.platformRef && left.platformRef === right.platformRef) return true;
    if (!left.key || !right.key || left.key !== right.key) return false;
    if (left.artistCount > 0 && right.artistCount > 0 && left.artistCount !== right.artistCount) return false;
    if (
        left.durationMs > 0
        && right.durationMs > 0
        && Math.abs(left.durationMs - right.durationMs) > VERSION_DURATION_TOLERANCE_MS
    ) {
        return false;
    }
    return true;
};
