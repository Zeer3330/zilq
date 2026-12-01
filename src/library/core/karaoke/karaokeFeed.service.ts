import type { SongResult } from '../../../types';
import type { MediaId, OmniProviderId } from '../../../types/onlineMusic';

import { recentPlaysOf } from '../home/explore/recentPlays';
import { omni } from '../../../services/onlineMusic/omni';
import { getOnlineMusicProvider } from '../../../services/onlineMusic/providerRegistry';
import { useOnlineProviderAccountStore } from '../../../stores/useOnlineProviderAccountStore';
import { POOL_ORDER, type KaraokePoolKey, type KaraokePools } from './karaokeFeed';

// src/library/core/karaoke/karaokeFeed.service.ts
// 四个推荐池的读取。只依赖服务层与 store，不 import 界面。
// 「最近播放」用本机 recentPlays（按平台 + 账户隔离），不新增 provider 契约：平台接口未核实前不猜结构。
// 「我喜欢」走 omni 公开的 getProviderLikedSongIds + getSongDetails；未登录/接口不给都只是该池空，
// 不拖垮另外三个池。

export const KARAOKE_POOL_PROVIDERS: Record<KaraokePoolKey, OmniProviderId> = {
    'kugou:recent': 'kugou',
    'kugou:liked': 'kugou',
    'netease:recent': 'netease',
    'netease:liked': 'netease',
};

export type KaraokePoolStatus = {
    key: KaraokePoolKey;
    /** login：该平台没登录；ok：有数据或确实没有；error：读取失败。 */
    state: 'ok' | 'login' | 'error';
    count: number;
};

export type KaraokePoolsResult = {
    pools: KaraokePools;
    statuses: KaraokePoolStatus[];
    /** 至少一个池读到内容。 */
    any: boolean;
};

const accountOf = (providerId: OmniProviderId) => (
    useOnlineProviderAccountStore.getState().accounts[providerId]
);

const providerLabel = (providerId: OmniProviderId): string => (
    getOnlineMusicProvider(providerId)?.shortName || (providerId === 'kugou' ? 'KuGou' : 'NetEase')
);

/** 本机记录的「最近播放」，只在本平台登录时读，避免把别的账户的歌混进来。 */
const recentPool = async (key: KaraokePoolKey, providerId: OmniProviderId): Promise<{
    songs: SongResult[];
    status: KaraokePoolStatus;
}> => {
    const account = accountOf(providerId);
    const userId = account?.user?.id;
    if (account?.status !== 'authenticated' || !userId) {
        return { songs: [], status: { key, state: 'login', count: 0 } };
    }
    const songs = recentPlaysOf(providerId, String(userId)).slice(0, 60);
    return { songs, status: { key, state: 'ok', count: songs.length } };
};

/**
 * 红心列表的歌单元信息在账户缓存里（首页那张「我喜欢 1771 首」的卡片就是它）。
 * user_playlist 被平台拒绝时，仍可拿缓存里的 collection id 走 playlist_track_all 读歌曲，
 * 不必把整个池标成失败。
 */
const cachedLikedCollection = (providerId: OmniProviderId) => (
    accountOf(providerId)?.collections?.find(collection => (
        collection.providerId === providerId
        && collection.type === 'playlist'
        && collection.isOwned !== false
        && (collection.name === '我喜欢' || collection.name === '我喜欢的音乐')
    ))
);

/** 红心：先取 id，再查详情；两种情况都按空处理而不是抛给整页。 */
const likedPool = async (key: KaraokePoolKey, providerId: OmniProviderId): Promise<{
    songs: SongResult[];
    status: KaraokePoolStatus;
}> => {
    const account = accountOf(providerId);
    const userId = account?.user?.id;
    if (account?.status !== 'authenticated' || !userId) {
        return { songs: [], status: { key, state: 'login', count: 0 } };
    }
    let ids: MediaId[];
    try {
        ({ ids } = await omni.getProviderLikedSongIds(providerId, userId));
    } catch (error) {
        const collection = cachedLikedCollection(providerId);
        if (!collection) throw error;
        const page = await omni.getCollectionTracks(collection, { limit: 60, offset: 0 });
        const songs = page.items.filter(item => item.id).slice(0, 60) as SongResult[];
        if (songs.length === 0) throw error;
        console.warn('[Karaoke] liked pool used cached playlist after provider refused', key, collection.id, error);
        return { songs, status: { key, state: 'ok', count: songs.length } };
    }
    if (ids.length === 0) return { songs: [], status: { key, state: 'ok', count: 0 } };
    const details = await omni.getSongDetails(providerId, ids.slice(0, 100));
    const songs: SongResult[] = details
        .filter(detail => detail.status === 'found')
        .map(detail => (detail as Extract<typeof detail, { status: 'found' }>).song as SongResult);
    return { songs: songs.slice(0, 60), status: { key, state: 'ok', count: songs.length } };
};

/** 单个池最多等 3 秒：平台接口没有统一超时，不能让整个推荐页卡在「加载中」。 */
const POOL_TIMEOUT_MS = 3000;

const withTimeout = async <T,>(promise: Promise<T>, key: KaraokePoolKey): Promise<T> => (
    await Promise.race([
        promise,
        new Promise<never>((_, reject) => setTimeout(
            () => reject(new Error(`karaoke pool ${key} timed out`)),
            POOL_TIMEOUT_MS,
        )),
    ])
);

/** 一次性并行读四池；每池单独兜底，失败只标自己。 */
export const loadKaraokePools = async (): Promise<KaraokePoolsResult> => {
    const entries = await Promise.all(POOL_ORDER.map(async (key): Promise<{
        key: KaraokePoolKey;
        songs: SongResult[];
        status: KaraokePoolStatus;
    }> => {
        const providerId = KARAOKE_POOL_PROVIDERS[key];
        try {
            const result = key.endsWith(':liked')
                ? await withTimeout(likedPool(key, providerId), key)
                : await withTimeout(recentPool(key, providerId), key);
            return { key, ...result };
        } catch (error) {
            console.warn('[Karaoke] feed pool failed', key, providerLabel(providerId), error);
            return { key, songs: [], status: { key, state: 'error', count: 0 } };
        }
    }));

    const pools: KaraokePools = {};
    const statuses: KaraokePoolStatus[] = [];
    entries.forEach(({ key, songs, status }) => {
        pools[key] = songs;
        statuses.push(status);
    });
    return { pools, statuses, any: entries.some(entry => entry.songs.length > 0) };
};

/** 一次搜索的结果：歌 + 它来自哪个平台（导航页要按行标来源，「全部」才有意义）。 */
export type KaraokeSearchHit = { song: SongResult; provider: OmniProviderId };

/** 每个平台最多等这么久：一个平台卡住不该让整次搜索停在「搜索中」。 */
const SEARCH_TIMEOUT_MS = 4000;
/** 每个平台最多收几行（有的音源不守 limit）。 */
const SEARCH_ROWS_PER_PROVIDER = 20;

const withSearchTimeout = async <T,>(promise: Promise<T>, providerId: OmniProviderId): Promise<T> => (
    await Promise.race([
        promise,
        new Promise<never>((_, reject) => setTimeout(
            () => reject(new Error(`karaoke search ${providerId} timed out`)),
            SEARCH_TIMEOUT_MS,
        )),
    ])
);

/**
 * 聚合搜索参与的平台，规则与搜索页（components/app/search/searchSources.ts）一致：
 * 启用的、配好的、要账号的必须已登录（没登录搜到也放不了）、并且这个平台确实能搜歌。
 * 不写死 kugou/netease：新加的 QQ 音乐这类平台只要启用并登录就自动参与。
 */
export const karaokeSearchProviderIds = (): OmniProviderId[] => {
    const summaries = omni.getProviderSummaries();
    return summaries
        .filter(summary => summary.availability.configured)
        .filter(summary => summary.requiresAccount === false || summary.status === 'authenticated')
        .filter(summary => omni.getProviderSearchKinds(summary.providerId).length > 0)
        .map(summary => summary.providerId);
};

/**
 * 搜索：指定平台就查那一个；「全部」（空串）把所有能搜的平台都查一遍再合并。
 * 不能退回 `omni.searchSongs`：那只查当前激活的平台，界面却写着「全部」。
 * 各平台独立 session、独立失败、独立超时：一个平台报错只少那几行，不拖垮整次搜索。
 */
export const searchKaraokeSongs = async (
    providerId: OmniProviderId,
    query: string,
): Promise<KaraokeSearchHit[]> => {
    const text = query.trim();
    if (!text) return [];
    const pick = (id: OmniProviderId) => withSearchTimeout(
        omni.searchProviderSongs(
            id,
            text,
            { limit: 20, offset: 0 },
            { session: 'karaoke-nav-search' },
        ),
        id,
    );
    if (providerId) {
        const page = await pick(providerId);
        return (page.items as SongResult[]).map(song => ({ song, provider: providerId }));
    }
    const providers = karaokeSearchProviderIds();
    const settled = await Promise.allSettled(providers.map(pick));
    const lists = settled
        .map((result, index) => {
            if (result.status === 'fulfilled') {
                // 有些音源（自定义源）不守 limit：每个平台最多收 20 行，别让一家的结果把整列铺满。
                return { provider: providers[index], items: (result.value.items as SongResult[]).slice(0, SEARCH_ROWS_PER_PROVIDER) };
            }
            console.warn('[Karaoke] search failed at', providers[index], result.reason);
            return null;
        })
        .filter((list): list is { provider: OmniProviderId; items: SongResult[] } => list !== null);
    const hits: KaraokeSearchHit[] = [];
    const seen = new Set<string>();
    // 交错合并：各平台轮流取一行，前几条就能看见来源不同的结果，而不是先排完酷狗再排网易云。
    const longest = Math.max(0, ...lists.map(list => list.items.length));
    for (let rank = 0; rank < longest; rank += 1) {
        lists.forEach(({ provider, items }) => {
            const song = items[rank];
            if (!song) return;
            // 同一平台内按 id 去重（分页重叠时会出现重复行）；跨平台的同名歌保留，来源不同就是不同条目。
            const key = `${provider}:${String(song.id)}`;
            if (seen.has(key)) return;
            seen.add(key);
            hits.push({ song, provider });
        });
    }
    return hits;
};
