import type {
    FoliumSourceCollection,
    FoliumSourceExplore,
    FoliumSourceExploreItem,
    FoliumSourceExplorePage,
    FoliumSourceExploreSection,
    FoliumSourceSong,
} from '@folia/folium';

// sources/kugou/core/kugouExplore.ts
// 酷狗的原生探索页（fork）。四块，从上到下：每日推荐 → 猜你喜欢 → 今日推荐 → 排行榜。
//
//   1. 每日推荐：everyday_recommend 的每日歌曲（虚拟歌单，点开是完整列表）
//   2. 猜你喜欢：推荐卡片 3001（虚拟歌单）
//   3. 今日推荐：gateway special_recommend 的主题歌单（带 global_collection_id，点开走现有歌单链路）
//   4. 排行榜：rank_list 的榜各一张卡，卡片副标题带前三首（rank_audio 取的），
//      封面/播放量/更新时间都来自接口；点开走 rank_audio 的完整曲目。
//
// 每块独立降级；刷新整页重读（refreshReadsAnew）。

/** 虚拟歌单构造器（实现与取曲都在 kugouProvider.ts）。 */
export interface KugouExploreVirtual {
    daily(): Promise<FoliumSourceCollection>;
    guess(): Promise<FoliumSourceCollection>;
    rank(info: {
        id: string;
        name: string;
        coverUrl?: string;
        playCount?: number;
        trackCount?: number;
        description?: string;
    }): FoliumSourceCollection;
}

export interface KugouExploreDeps {
    song(raw: unknown): FoliumSourceSong;
    collection(raw: unknown, type?: string): FoliumSourceCollection;
    request(operation: 'rank_list' | 'rank_audio' | 'explore_recommend', params?: Record<string, unknown>): Promise<unknown>;
    virtual: KugouExploreVirtual;
}

const RECOMMEND_LIMIT = 12;
/** 排行榜区的榜数：探索页第一面七个（首项大卡 + 六个等大卡），翻一页再放九个 */
const RANK_CARDS = 16;
/** 排行榜卡片上预览的歌数 */
const RANK_PREVIEW = 3;
/** 大卡（首项）占整行，能放六首 */
const RANK_PREVIEW_LARGE = 6;
/** 预览歌曲一次读几个榜（十六个串着读太慢） */
const RANK_PREVIEW_CONCURRENCY = 4;

const listOf = (response: unknown): Array<Record<string, unknown>> => {
    if (Array.isArray(response)) return response as Array<Record<string, unknown>>;
    const data = (response as { data?: unknown } | null | undefined)?.data;
    if (Array.isArray(data)) return data as Array<Record<string, unknown>>;
    for (const source of [data, response]) {
        if (!source || typeof source !== 'object') continue;
        for (const key of ['info', 'list', 'music', 'songs', 'songlist', 'song_list', 'special_list', 'audios']) {
            const value = (source as Record<string, unknown>)[key];
            if (Array.isArray(value)) return value as Array<Record<string, unknown>>;
        }
    }
    return [];
};

const textOf = (value: unknown): string => String(value ?? '').trim();
/** 限流的 map：最多同时 limit 个，结果按原顺序返回（一个失败由调用方自己兜住） */
const mapLimited = async <T, R>(
    list: readonly T[],
    limit: number,
    task: (item: T, index: number) => Promise<R>,
): Promise<R[]> => {
    const results = new Array<R>(list.length);
    let next = 0;
    const workers = Array.from({ length: Math.min(Math.max(1, limit), list.length) }, async () => {
        for (;;) {
            const index = next++;
            if (index >= list.length) return;
            results[index] = await task(list[index] as T, index);
        }
    });
    await Promise.all(workers);
    return results;
};
const numberOf = (value: unknown): number | undefined => {
    const parsed = Number(value);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
};

/** 歌曲名：酷狗各接口叫法不一，优先结构化字段，退回「歌手 - 歌名」的 filename */
const songTitle = (raw: Record<string, unknown>): string => {
    const direct = textOf(
        raw?.['songname'] ?? raw?.['song_name'] ?? raw?.['name'] ?? raw?.['audio_name'] ?? raw?.['ori_audio_name'],
    );
    if (direct) return direct;
    const file = textOf(raw?.['filename']);
    if (!file) return '';
    const cut = file.indexOf(' - ');
    return cut > 0 ? file.slice(cut + 3).trim() : file;
};

const songArtist = (raw: Record<string, unknown>): string => {
    const direct = textOf(raw?.['singername'] ?? raw?.['singer_name'] ?? raw?.['author_name']);
    if (direct) return direct;
    const authors = raw?.['authors'];
    if (Array.isArray(authors)) {
        const names = authors.map(author => textOf((author as Record<string, unknown>)?.['author_name'])).filter(Boolean);
        if (names.length) return names.join(' / ');
    }
    const file = textOf(raw?.['filename']);
    const cut = file.indexOf(' - ');
    return cut > 0 ? file.slice(0, cut).trim() : '';
};

const asCollectionItem = (
    collection: FoliumSourceCollection,
    subtitle?: string,
    preview?: Array<{ title: string; artist?: string }>,
): FoliumSourceExploreItem | null => (
    collection.id
        ? { kind: 'collection', collection, ...(subtitle ? { subtitle } : {}), ...(preview && preview.length ? { preview } : {}) }
        : null
);

export const createKugouExplore = ({ song, collection, request, virtual }: KugouExploreDeps): FoliumSourceExplore => ({
    async getFeed(): Promise<FoliumSourceExplorePage> {
        const sections: FoliumSourceExploreSection[] = [];
        /** 预览前三首用的行内歌曲（rank_list 有些版本直接带回来） */
        const inlineSongs = (raw: Record<string, unknown>): Array<Record<string, unknown>> => {
            for (const key of ['songs', 'songlist', 'song_list', 'list']) {
                const value = raw?.[key];
                if (Array.isArray(value)) return value as Array<Record<string, unknown>>;
            }
            return [];
        };

        /* 1) 每日推荐 */
        try {
            const daily = await virtual.daily();
            const item = asCollectionItem(daily);
            if (item) sections.push({ id: 'daily', title: '每日推荐', items: [item], form: 'lead' });
        } catch (error) {
            console.warn('[KugouExplore] daily failed', error instanceof Error ? error.message : error);
        }

        /* 2) 猜你喜欢 */
        try {
            const guess = await virtual.guess();
            const item = asCollectionItem(guess);
            if (item) sections.push({ id: 'guess', title: '猜你喜欢', items: [item], form: 'lead' });
        } catch (error) {
            console.warn('[KugouExplore] guess failed', error instanceof Error ? error.message : error);
        }

        /* 3) 推荐歌单：主题歌单合集（横向卡片，封面上角压播放量） */
        try {
            const response = await request('explore_recommend');
            const items = listOf(response)
                .map(raw => asCollectionItem(collection(raw, 'playlist')))
                .filter((item): item is FoliumSourceExploreItem => item !== null)
                .slice(0, RECOMMEND_LIMIT);
            if (items.length > 0) sections.push({ id: 'recommend', title: '推荐歌单', items, form: 'row' });
        } catch (error) {
            console.warn('[KugouExplore] recommend failed', error instanceof Error ? error.message : error);
        }

        /* 4) 排行榜：每榜一张卡，副标题是前三首 */
        try {
            const rankResponse = await request('rank_list', { plat: 2, withsong: 1, parentid: 0 });
            const ranks = listOf(rankResponse)
                .map(raw => ({
                    id: textOf(raw?.['rankid'] ?? raw?.['rank_id'] ?? raw?.['id']),
                    name: textOf(raw?.['rankname'] ?? raw?.['rank_name'] ?? raw?.['name']),
                    cover: textOf(raw?.['imgurl'] ?? raw?.['album_img_9'] ?? raw?.['img'] ?? raw?.['pic'])
                        .replace('{size}', '240'),
                    playCount: numberOf(raw?.['play_times'] ?? raw?.['play_count'] ?? raw?.['total_play_count'] ?? raw?.['playcount']),
                    trackCount: numberOf(raw?.['songcount'] ?? raw?.['song_count'] ?? raw?.['total']),
                    update: textOf(raw?.['update_frequency'] ?? raw?.['updateFrequency'] ?? raw?.['update_type']),
                    inline: inlineSongs(raw),
                }))
                .filter(rank => rank.id && rank.name)
                .slice(0, RANK_CARDS);

            // 先并行把每个榜的预览读回来（一次四个），再按榜单顺序组装卡片。
            const previews = await mapLimited(ranks, RANK_PREVIEW_CONCURRENCY, async (rank, index) => {
                const want = index === 0 ? RANK_PREVIEW_LARGE : RANK_PREVIEW;
                if (rank.inline.length > 0) return rank.inline;
                try {
                    return listOf(await request('rank_audio', { rankid: rank.id, page: 1, pagesize: want }));
                } catch {
                    return [];
                }
            });

            const items: FoliumSourceExploreItem[] = [];
            for (const [index, rank] of ranks.entries()) {
                const want = index === 0 ? RANK_PREVIEW_LARGE : RANK_PREVIEW;
                const preview = previews[index] ?? [];
                const lines = preview
                    .map(raw => {
                        const normalized = song(raw);
                        return {
                            title: songTitle(raw),
                            artist: songArtist(raw),
                            ...(normalized.id ? { song: normalized } : {}),
                            ...(normalized.album?.coverUrl ? { coverUrl: normalized.album.coverUrl } : {}),
                        };
                    })
                    .filter(line => Boolean(line.title))
                    .slice(0, want);
                const top = lines.map((line, index) => `${index + 1} ${line.title}`).join(' · ');
                const item = asCollectionItem(
                    virtual.rank({
                        id: rank.id,
                        name: rank.name,
                        ...(rank.cover ? { coverUrl: rank.cover } : {}),
                        ...(rank.playCount !== undefined ? { playCount: rank.playCount } : {}),
                        ...(rank.trackCount !== undefined ? { trackCount: rank.trackCount } : {}),
                        ...(rank.update ? { description: rank.update } : {}),
                    }),
                    top || undefined,
                    lines,
                );
                if (item) items.push(item);
            }
            if (items.length > 0) sections.push({ id: 'ranks', title: '排行榜', items, form: 'lead-grid' });
        } catch (error) {
            console.warn('[KugouExplore] ranks failed', error instanceof Error ? error.message : error);
        }

        console.info('[KugouExplore] feed built', sections.map(section => `${section.id}:${section.items.length}`).join(' > '));
        return { sections, refreshReadsAnew: true };
    },
});
