import type {
    FoliumSourceCollection,
    FoliumSourceExplore,
    FoliumSourceExploreItem,
    FoliumSourceExplorePage,
    FoliumSourceExploreSection,
    FoliumSourceSong,
} from '@folia/folium';

// sources/kugou/core/kugouExplore.ts
// 酷狗的原生探索页（fork）：给 provider 装上 'explore@1'，让首页的「探索」页签对酷狗可用。
//
// 三块（每块独立降级，一块挂了其它块照常出）：
//   1. 「为你推荐」——虚拟歌单卡片：每日推荐（everyday_recommend）、猜你喜欢（推荐卡片 3001）。
//      点开走 provider 的虚拟歌单取曲路径（kugouProvider 的 getKugouRecommendationPage）。
//   2. 「排行榜」——每个榜一张虚拟歌单卡，点开走 rank_audio 拉曲目。
//   3. 「今日推荐」——gateway special_recommend 的主题歌单（带 global_collection_id，
//      点开走现有的 getPlaylistTracks，不用动集合解析）。
//
// 刷新语义：refreshReadsAnew —— 每次刷新整页重读（接口本身就是每次现算的）。

/** 虚拟歌单（每日推荐 / 猜你喜欢 / 榜单）构造器，实现与取曲都在 kugouProvider.ts。 */
export interface KugouExploreVirtual {
    daily(): Promise<FoliumSourceCollection>;
    guess(): Promise<FoliumSourceCollection>;
    rank(id: string, name: string, coverUrl?: string): FoliumSourceCollection;
}

export interface KugouExploreDeps {
    song(raw: unknown): FoliumSourceSong;
    collection(raw: unknown, type?: string): FoliumSourceCollection;
    request(operation: 'rank_list' | 'rank_audio' | 'explore_recommend', params?: Record<string, unknown>): Promise<unknown>;
    virtual: KugouExploreVirtual;
}

/** 每个架给出的条数：一次读完，不做游标 */
const RECOMMEND_LIMIT = 12;
const RANK_CARDS = 4;

/** 各接口把清单放在不同键下：info / list / music / songs / special_list 都试一遍 */
const listOf = (response: unknown): Array<Record<string, unknown>> => {
    if (Array.isArray(response)) return response as Array<Record<string, unknown>>;
    const data = (response as { data?: unknown } | null | undefined)?.data;
    if (Array.isArray(data)) return data as Array<Record<string, unknown>>;
    for (const source of [data, response]) {
        if (!source || typeof source !== 'object') continue;
        for (const key of ['info', 'list', 'music', 'songs', 'special_list', 'audios']) {
            const value = (source as Record<string, unknown>)[key];
            if (Array.isArray(value)) return value as Array<Record<string, unknown>>;
        }
    }
    return [];
};

const textOf = (value: unknown): string => String(value ?? '').trim();

const asCollectionItem = (collection: FoliumSourceCollection): FoliumSourceExploreItem | null => (
    collection.id ? { kind: 'collection', collection } : null
);

export const createKugouExplore = ({ song: _song, collection, request, virtual }: KugouExploreDeps): FoliumSourceExplore => ({
    async getFeed(): Promise<FoliumSourceExplorePage> {
        const sections: FoliumSourceExploreSection[] = [];

        /* 1) 为你推荐：每日推荐 + 猜你喜欢（虚拟歌单卡，点开是歌曲列表） */
        try {
            const built = await Promise.allSettled([virtual.daily(), virtual.guess()]);
            const items = built
                .map(result => (result.status === 'fulfilled' ? asCollectionItem(result.value) : null))
                .filter((item): item is FoliumSourceExploreItem => item !== null);
            if (items.length > 0) sections.push({ id: 'for-you', title: '为你推荐', items });
        } catch (error) {
            console.warn('[KugouExplore] for-you block failed', error instanceof Error ? error.message : error);
        }

        /* 2) 排行榜：每个榜一张虚拟歌单卡 */
        try {
            const rankResponse = await request('rank_list', { plat: 2, withsong: 1, parentid: 0 });
            const items = listOf(rankResponse)
                .map(raw => ({
                    id: textOf(raw?.['rankid'] ?? raw?.['rank_id'] ?? raw?.['id']),
                    name: textOf(raw?.['rankname'] ?? raw?.['rank_name'] ?? raw?.['name']),
                    cover: textOf(raw?.['imgurl'] ?? raw?.['album_img_9'] ?? raw?.['img'] ?? raw?.['pic']),
                }))
                .filter(rank => rank.id && rank.name)
                .slice(0, RANK_CARDS)
                .map(rank => asCollectionItem(virtual.rank(rank.id, rank.name, rank.cover ? rank.cover.replace('{size}', '240') : undefined)))
                .filter((item): item is FoliumSourceExploreItem => item !== null);
            if (items.length > 0) {
                sections.push({ id: 'ranks', title: '排行榜', items });
            } else {
                console.info('[KugouExplore] rank_list gave no usable cards');
            }
        } catch (error) {
            console.warn('[KugouExplore] rank block failed', error instanceof Error ? error.message : error);
        }

        /* 3) 今日推荐：gateway special_recommend 的主题歌单 */
        try {
            const response = await request('explore_recommend');
            const items = listOf(response)
                .map(raw => asCollectionItem(collection(raw, 'playlist')))
                .filter((item): item is FoliumSourceExploreItem => item !== null)
                .slice(0, RECOMMEND_LIMIT);
            if (items.length > 0) sections.push({ id: 'recommend', title: '今日推荐', items });
        } catch (error) {
            console.warn('[KugouExplore] recommend block failed', error instanceof Error ? error.message : error);
        }

        console.info('[KugouExplore] feed built', { sections: sections.map(section => `${section.id}:${section.items.length}`) });
        return { sections, refreshReadsAnew: true };
    },
});
