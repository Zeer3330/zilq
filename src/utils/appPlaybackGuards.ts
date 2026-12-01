import type { SongResult } from '../types';
import type { LocalSongReference } from '../types/localLibrary';
import type { NavidromeSong } from '../types/navidrome';
import type { OnlineProviderId, PlaybackSourceRef } from '../types/onlineMusic';
import { platformOfProvider, splitLxSongId } from './songPlatformTable';

// Runtime guards for the unified playback song model.
export type PlaybackSongSource = OnlineProviderId | 'local' | 'navidrome' | 'stage';

export const isNavidromePlaybackSong = (song: SongResult | null | undefined): song is NavidromeSong => {
    return Boolean(song && (song as any).isNavidrome === true);
};

export const resolveNavidromePlaybackCarrier = (
    song: SongResult | NavidromeSong | null | undefined
): NavidromeSong | null => {
    if (!song) {
        return null;
    }

    const candidate = song as NavidromeSong & {
        navidromeData?: NavidromeSong['navidromeData'] | NavidromeSong;
    };

    if (candidate.navidromeData && (candidate.navidromeData as NavidromeSong).isNavidrome === true) {
        return candidate.navidromeData as NavidromeSong;
    }

    if (candidate.isNavidrome === true && candidate.navidromeData) {
        return candidate;
    }

    return null;
};

export const isLocalPlaybackSong = (
    song: SongResult | null | undefined
): song is SongResult & { isLocal: true; localRef: LocalSongReference } => {
    return Boolean(
        song &&
        !isNavidromePlaybackSong(song) &&
        (((song as any).isLocal === true) || Boolean((song as any).localRef?.songId))
    );
};

export const isStagePlaybackSong = (song: SongResult | null | undefined): boolean => {
    return Boolean(song && (song.sourceRef?.kind === 'stage' || (song as any).isStage === true));
};

export const getPlaybackSourceRef = (song: SongResult): PlaybackSourceRef => {
    if (song.sourceRef) return song.sourceRef;
    if (isStagePlaybackSong(song)) return { kind: 'stage', mediaId: String(song.id) };
    if (isLocalPlaybackSong(song)) return { kind: 'local', mediaId: song.localRef.songId };
    if (isNavidromePlaybackSong(song)) {
        const carrier = resolveNavidromePlaybackCarrier(song);
        return { kind: 'navidrome', mediaId: String(carrier?.navidromeData.id || song.id) };
    }
    const isLegacyCloudSong = song.sourceType === 'cloud' || song.t === 1 || song.t === 2;
    const providerId: OnlineProviderId = (song as any).providerId || 'netease';
    return {
        kind: 'online',
        providerId,
        mediaId: String(song.id),
        ...(isLegacyCloudSong ? { variant: 'cloud' } : {}),
    };
};

// Upgrades legacy persisted songs before they enter source-aware playback paths.
export const normalizePlaybackSongSource = <T extends SongResult>(song: T): T & { sourceRef: PlaybackSourceRef } => (
    song.sourceRef ? song as T & { sourceRef: PlaybackSourceRef } : { ...song, sourceRef: getPlaybackSourceRef(song) }
);

export const getOnlineProviderIdForSong = (
    song: SongResult | null | undefined,
): OnlineProviderId | null => {
    if (!song) return null;
    const sourceRef = getPlaybackSourceRef(song);
    return sourceRef.kind === 'online' ? sourceRef.providerId : null;
};

export const isOnlinePlaybackSong = (song: SongResult | null | undefined): boolean => (
    Boolean(song && getPlaybackSourceRef(song).kind === 'online')
);

export const getPlaybackSongSource = (song: SongResult): PlaybackSongSource => {
    const sourceRef = getPlaybackSourceRef(song);
    return sourceRef.kind === 'online' ? sourceRef.providerId : sourceRef.kind;
};

// Builds a collision-safe identity for queue operations across all playback sources.
export const getPlaybackSongKey = (song: SongResult): string => {
    const sourceRef = getPlaybackSourceRef(song);
    if (sourceRef.kind === 'online') {
        return `online:${sourceRef.providerId}:${sourceRef.mediaId}`;
    }
    return `${sourceRef.kind}:${sourceRef.mediaId}`;
};

export const isSamePlaybackSong = (
    first: SongResult | null | undefined,
    second: SongResult | null | undefined,
): boolean => Boolean(first && second && getPlaybackSongKey(first) === getPlaybackSongKey(second));

/**
 * 红心认的身份：本地下载曲除了自己的 local: 键，还要认它当初那首在线歌的键——
 * 用户看到、收藏的是同一首歌，不能因为音频换成本地文件就变成另一颗心。
 *
 * 洛雪歌与它的官方身份也是同一首歌的两个键（`online:lxmusic:kg:H` / `online:kugou:H`）：
 * 包装条件按登录平台变过，历史与旧红心因此可能落在任一边。两个键都认，红心就不会因为包装而丢；
 * 取消时这些键会被一次清掉，不会留下让红心又亮起来的旧条目。
 */
export const getUnifiedLikeKeys = (song: SongResult | null | undefined): string[] => {
    if (!song) return [];
    const keys = [getPlaybackSongKey(song)];
    const identity = (song as SongResult & { likeIdentityRef?: PlaybackSourceRef }).likeIdentityRef;
    if (identity?.kind === 'online') {
        const onlineKey = `online:${identity.providerId}:${identity.mediaId}`;
        if (!keys.includes(onlineKey)) keys.push(onlineKey);
    }
    const alias = lxIdentityAliasOf(song);
    if (alias && !keys.includes(alias)) keys.push(alias);
    return keys;
};

/** 这首歌的另一半身份键（洛雪 ↔ 官方平台）；同一首歌没有两个身份时 null。 */
const lxIdentityAliasOf = (song: SongResult): string | null => {
    const ref = getPlaybackSourceRef(song);
    if (ref.kind !== 'online') return null;
    if (ref.providerId === 'lxmusic') {
        const official = splitLxSongId(ref.mediaId);
        return official ? `online:${official.row.providerId}:${official.nativeId}` : null;
    }
    const row = platformOfProvider(ref.providerId);
    if (!row || !row.nativeId.test(ref.mediaId)) return null;
    return `online:lxmusic:${row.key}:${ref.mediaId}`;
};

/** 红心串行用的键：同一首歌在两种身份下必须是同一把键，所以用「规范身份」（官方平台那一个）。 */
export const getUnifiedLikeKey = (song: SongResult): string => {
    const ref = getPlaybackSourceRef(song);
    if (ref.kind === 'online') {
        if (ref.providerId === 'lxmusic') {
            const official = splitLxSongId(ref.mediaId);
            if (official) return `online:${official.row.providerId}:${official.nativeId}`;
        } else {
            return `online:${ref.providerId}:${ref.mediaId}`;
        }
    }
    return getUnifiedLikeKeys(song).at(-1) ?? getPlaybackSongKey(song);
};

/** 写进「我喜欢的音乐」时用线上原曲身份，避免存一条探索页认不出来的 local: 条目。 */
export const getLikeIdentitySong = (song: SongResult): SongResult => {
    const identity = (song as SongResult & { likeIdentityRef?: PlaybackSourceRef }).likeIdentityRef;
    if (!identity || identity.kind !== 'online') return song;
    const { isLocal: _isLocal, localRef: _localRef, likeIdentityRef: _identity, ...rest } = song as SongResult & {
        isLocal?: boolean; localRef?: unknown; likeIdentityRef?: PlaybackSourceRef;
    };
    return { ...rest, sourceRef: identity };
};

/**
 * The song a song's audio is taken from, where its own source cannot play it and another source has
 * the same track (a manually chosen carrier). Null for a song that plays from its own source, and for
 * a carrier that is not an online song — only online songs are ever carried.
 *
 * The identity stays the song's own: `getPlaybackSongKey` never reads this, so the queue, the heart,
 * the history and the playlists keep naming the same song while the bytes come from elsewhere.
 */
export const getAudioCarrier = (song: SongResult | null | undefined): SongResult | null => {
    const carrier = song?.playbackVia?.song;
    if (!carrier || carrier === song) return null;
    return getPlaybackSourceRef(carrier).kind === 'online' ? carrier : null;
};

/**
 * 这首歌的声音是不是洛雪音源出的。两种形态都算：
 *  1. 歌本身就是洛雪音源的（搜索页直接播，id 形如 kg:xxx / tx:xxx，没有 playbackVia）；
 *  2. 别的平台的歌手动换源，音频载体是洛雪的（playbackVia.song）。
 * 音质页据此整页换成洛雪信息。身份/收藏/队列仍按原歌，不受这里影响。
 */
export const isAudioFromProvider = (
    song: SongResult | null | undefined,
    providerId: OnlineProviderId,
): boolean => {
    if (!song) return false;
    // 有载体时声音出自载体（哪怕歌本身是别家的）：洛雪歌换到别家，音质页就该显示那家。
    const carrier = getAudioCarrier(song);
    if (carrier) return getOnlineProviderIdForSong(carrier) === providerId;
    // 没载体才看歌自己的音源：搜索页直接播的洛雪歌走这条。
    return getOnlineProviderIdForSong(song) === providerId;
};

/** `song` with its audio taken from `carrier`. The carrier keeps none of its own, so there is no chain. */
export const withAudioCarrier = <T extends SongResult>(song: T, carrier: SongResult): T => {
    const { playbackVia: _nested, ...bare } = carrier;
    return { ...song, playbackVia: { song: bare } };
};

/** `song` playing from its own source again. */
export const withoutAudioCarrier = <T extends SongResult>(song: T): T => {
    if (!song.playbackVia) return song;
    const { playbackVia: _dropped, ...bare } = song;
    return bare as T;
};

export const replacePlaybackSongInQueue = (
    queue: SongResult[],
    replacement: SongResult,
): SongResult[] => {
    const replacementKey = getPlaybackSongKey(replacement);
    let replaced = false;
    const nextQueue = queue.map(song => {
        if (getPlaybackSongKey(song) !== replacementKey) return song;
        replaced = true;
        return replacement;
    });
    return replaced ? nextQueue : [replacement, ...nextQueue];
};

// Like replacePlaybackSongInQueue, but a song the queue does not hold is not put in front of it: null then.
// For the writes that only refresh an entry (its replay gain, a reloaded copy), where adding the song back
// would undo its removal from the queue.
export const replacePlaybackSongWhereQueued = (
    queue: SongResult[],
    replacement: SongResult,
): SongResult[] | null => {
    const replacementKey = getPlaybackSongKey(replacement);
    let replaced = false;
    const nextQueue = queue.map(song => {
        if (getPlaybackSongKey(song) !== replacementKey) return song;
        replaced = true;
        return replacement;
    });
    return replaced ? nextQueue : null;
};

// The same songs in the same order, by playback key (equal copies of the entries count as the same).
export const samePlaybackKeySequence = (
    first: readonly SongResult[],
    second: readonly SongResult[],
): boolean => first === second || (
    first.length === second.length
    && first.every((song, index) => getPlaybackSongKey(song) === getPlaybackSongKey(second[index]))
);

export const hasMixedPlaybackSources = (queue: SongResult[]): boolean => (
    new Set(queue.map(getPlaybackSongSource)).size > 1
);
