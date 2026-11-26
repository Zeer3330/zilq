import type {
    FoliumSourceCollection,
    FoliumSourceExplore,
    FoliumSourceExploreItem,
    FoliumSourceExplorePage,
    FoliumSourceExploreSection,
    FoliumSourceSong,
} from '@folia/folium';

// sources/kugou/core/kugouExplore.ts
// 酷狗的原生探索页（fork）。从上到下：每日推荐 → 猜你喜欢 → 排行榜 → 推荐歌单 → 个性化歌曲卡流，
// 下拉继续追加卡流的下一轮。
//
//   1. 每日推荐：everyday_recommend 的每日歌曲，铺成纯歌曲网格（两列四行、整栏可翻页）
//   2. 猜你喜欢：推荐卡片 3001 的歌曲，同样铺成歌曲网格
//   3. 排行榜：rank_list 的榜各一张卡，副标题带前三首（rank_audio 取的）。
//   4. 推荐歌单：special_recommend 的主题歌单，row-fit 单栏卡片（指上去露前三首）。
//   5. 个性化歌曲卡流：每轮抽 12 张 top_card 卡（见 pickCardRound）——固定 46 种子卡 / 93 相似推荐 /
//      1 私人专属好歌 / 22 红心四张，再随机拿个人化 3 张、精选 2 张、音质 2 张、场景 1 张，
//      随机部分与上一轮不重复；标题一律原样用平台 rec_desc。平台每次请求都给新的 seed/歌曲，
//      所以同一张卡隔一轮再出现时也是新歌（见 readCardStream）。新歌速递与主题类内容都由卡流里的卡给出
//      （24「新歌速递，每天都有新鲜感」、30/35/36 等场景卡），不再单独挂栏。
//
// 每块独立降级；刷新整页重读（refreshReadsAnew）。下拉只追加新一轮歌曲卡，不重读首屏固定栏目。

/** 每日推荐 / 猜你喜欢：除了虚拟歌单本体，还要把曲目交给页面铺成歌曲网格。 */
export interface KugouVirtualSongs {
    collection: FoliumSourceCollection;
    songs: FoliumSourceSong[];
}

/** 虚拟歌单构造器（实现与取曲都在 kugouProvider.ts）。 */
export interface KugouExploreVirtual {
    daily(): Promise<KugouVirtualSongs>;
    guess(): Promise<KugouVirtualSongs>;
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
    song: (raw: unknown) => FoliumSourceSong;
    collection: (raw: unknown, type?: string) => FoliumSourceCollection;
    request: (
        operation: 'rank_list' | 'rank_audio' | 'explore_recommend' | 'playlist_track_all'
            | 'top_card_youth' | 'top_card',
        params?: Record<string, string | number | boolean | undefined>,
    ) => Promise<unknown>;
    virtual: KugouExploreVirtual;
    /** 从头读一页时丢掉音源侧按天/按歌缓存的曲目，让刷新拿到的确是平台现在给的。 */
    invalidate?: () => void;
}

/*
 * 卡流的 id 按类别分池，每轮抽一批而不是把 51 张全铺开（一轮 12 张，见 pickCardRound）：
 * 固定四张 → 个人化随机 3 → 精选 2 → 音质 2 → 场景 1；随机部分避开上一轮抽中的。
 * 池子里的文案与实测歌数记在下面每个池子旁边；平台给不出歌的卡（34/37/38/41/44/59/71/76）
 * 不放进任何池子，免得白占一个栏位。
 */
/** 每轮必出的四张，顺序即铺栏顺序：46 种子卡（听「X」的人也在听）、93 相似推荐、1 私人专属好歌、22 红心。 */
const CARD_ALWAYS = [46, 93, 1, 22] as const;
const CARD_ALWAYS_SET: ReadonlySet<number> = new Set(CARD_ALWAYS);
/** 个人化 / 行为类的轮换池（26 欢迎回来 / 40 红心收藏 / 48 红心重温 / 56 以前爱听的 / 63 免费听专属回忆 /
 *  64 搜过的旋律 / 65 每周回顾 / 66 月度盘点 / 67 年度盘点 / 69 心动重逢 / 70 新旋律 / 72 小众歌单 / 73 今天的歌 / 74 今日宜听）。 */
const CARD_PERSONAL_POOL = [26, 40, 48, 56, 63, 64, 65, 66, 67, 69, 70, 72, 73, 74] as const;
/** 曲库运营 / 精选类（2 经典怀旧 / 3 热门好歌 / 4 小众宝藏 / 5 潮流尝鲜 / 6 VIP / 33 星曜 / 39 AI 唱 / 49 本周上榜 / 62 会员免费 / 68 偏爱原唱）。 */
const CARD_LIBRARY_POOL = [2, 3, 4, 5, 6, 33, 39, 49, 62, 68] as const;
/** 音质类（18 杜比 / 19 蝰蛇母带 / 20 蝰蛇全景声 / 57 Hi-Res / 58 无损 / 61 索尼 360RA）。 */
const CARD_QUALITY_POOL = [18, 19, 20, 57, 58, 61] as const;
/** 场景 / 风格类（16 生日 / 17 DJ / 21 流行国语 / 24 新歌速递 / 30 中国风 / 35 粤语 / 36 游戏 BGM /
 *  55 说唱 / 60 和朋友一起听）。24 就是原先单独挂的「新歌速递」栏，现在只作为卡流中的一张出现。 */
const CARD_SCENE_POOL = [16, 17, 21, 24, 30, 35, 36, 55, 60] as const;
/** 每轮各类随机几张。 */
const CARD_ROUND_PICKS = { personal: 3, library: 2, quality: 2, scene: 1 } as const;
/** 每张卡铺几首（截图里是两列四行共八首）。 */
const CARD_STREAM_SONGS = 8;
/** 卡流请求并发：账号相关接口不宜一次打太多。 */
const CARD_STREAM_CONCURRENCY = 4;
/** 推荐歌单 row-fit 栏的卡片数。 */
const RECOMMEND_LIMIT = 12;
/** 推荐歌单卡片指上去露几首。 */
const RECOMMEND_PREVIEW = 3;
/** 排行榜区的榜数：探索页第一面七个（首项大卡 + 六个等大卡），翻一页再放九个 */
const RANK_CARDS = 16;
/** 排行榜卡片上预览的歌数 */
const RANK_PREVIEW = 3;
/** 大卡（首项）占整行，能放八首 */
const RANK_PREVIEW_LARGE = 8;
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

const textOf = (value: unknown): string => (
    typeof value === 'string' || typeof value === 'number' ? String(value) : ''
).trim();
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
            results[index] = await task(list[index], index);
        }
    });
    await Promise.all(workers);
    return results;
};
const numberOf = (value: unknown): number | undefined => {
    const parsed = Number(value);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
};

/** 洗牌（Fisher–Yates），不改原数组。 */
const shuffled = <T,>(list: readonly T[]): T[] => {
    const copy = [...list];
    for (let index = copy.length - 1; index > 0; index -= 1) {
        const swap = Math.floor(Math.random() * (index + 1));
        [copy[index], copy[swap]] = [copy[swap], copy[index]];
    }
    return copy;
};

/** 从池子里取 count 张：先抽上一轮没出现过的，不够再用上一轮的补（池子都比 count 大，正常不会补）。 */
const pickCards = (pool: readonly number[], count: number, avoid: ReadonlySet<number>): number[] => {
    const fresh = shuffled(pool.filter(id => !avoid.has(id)));
    const used = shuffled(pool.filter(id => avoid.has(id)));
    return [...fresh, ...used].slice(0, count);
};

/**
 * 一轮的卡片 id：固定的四张在前，其后依次是个人化、精选、音质、场景的随机卡。
 * `avoid` 是上一轮随机拿到的卡，本轮先避开它们，保证相邻两轮不会出现同一批随机卡。
 */
const pickCardRound = (avoid: ReadonlySet<number>): number[] => [
    ...CARD_ALWAYS,
    ...pickCards(CARD_PERSONAL_POOL, CARD_ROUND_PICKS.personal, avoid),
    ...pickCards(CARD_LIBRARY_POOL, CARD_ROUND_PICKS.library, avoid),
    ...pickCards(CARD_QUALITY_POOL, CARD_ROUND_PICKS.quality, avoid),
    ...pickCards(CARD_SCENE_POOL, CARD_ROUND_PICKS.scene, avoid),
];

/** 歌曲名：酷狗各接口叫法不一，优先结构化字段，退回「歌手 - 歌名」的 filename */
const songTitle = (raw: Record<string, unknown>): string => {
    const direct = textOf(
        raw['songname'] ?? raw['song_name'] ?? raw['name'] ?? raw['audio_name'] ?? raw['ori_audio_name'],
    );
    if (direct) return direct;
    const file = textOf(raw['filename']);
    if (!file) return '';
    const cut = file.indexOf(' - ');
    return cut > 0 ? file.slice(cut + 3).trim() : file;
};

const songArtist = (raw: Record<string, unknown>): string => {
    const direct = textOf(raw['singername'] ?? raw['singer_name'] ?? raw['author_name']);
    if (direct) return direct;
    const authors = raw['authors'];
    if (Array.isArray(authors)) {
        const names = authors.map(author => textOf((author as Record<string, unknown>)['author_name'])).filter(Boolean);
        if (names.length) return names.join(' / ');
    }
    const file = textOf(raw['filename']);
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

export const createKugouExplore = (deps: KugouExploreDeps): FoliumSourceExplore => {
    const { song, collection, request, virtual } = deps;
    /** 上一轮随机拿到的卡（不含每轮必出的固定四张），下一轮抽卡时避开它们。 */
    let lastPicks: ReadonlySet<number> = new Set<number>();
    /** 一页歌的前几首：歌名、歌手、歌曲本体（能直接放）、它自己的封面。排行榜和推荐歌单共用。 */
    const toPreviewLines = (raws: Array<Record<string, unknown>>, limit: number) => raws
        .map(raw => {
            const normalized = song(raw);
            // playlist_track_all 的一条只有 name：「歌手 - 歌名」，没有分列的歌名/歌手字段，
            // 这里按第一个 「 - 」 拆开（歌名里带连字符的情况少，平台自己的客户端也这么拆）。
            let title = songTitle(raw);
            let artist = songArtist(raw);
            if (!artist) {
                const cut = title.indexOf(' - ');
                if (cut > 0) {
                    artist = title.slice(0, cut).trim();
                    title = title.slice(cut + 3).trim();
                }
            }
            return {
                title,
                artist,
                ...(normalized.id ? { song: normalized } : {}),
                ...(normalized.album?.coverUrl ? { coverUrl: normalized.album.coverUrl } : {}),
            };
        })
        .filter(line => Boolean(line.title))
        .slice(0, limit);
    /** 读一个歌单的前几首：一次 playlist_track_all（id 用 global_collection_id），失败就当没读到。 */
    const readCollectionPreview = async (globalCollectionId: string, limit: number): Promise<Array<Record<string, unknown>>> => {
        if (!globalCollectionId) return [];
        try {
            return listOf(await request('playlist_track_all', { id: globalCollectionId, page: 1, pagesize: limit }));
        } catch (error) {
            console.warn('[KugouExplore] collection preview failed', globalCollectionId, error instanceof Error ? error.message : error);
            return [];
        }
    };

    /** 桌面桥接/Web 两层信封里真正装卡片信息的那一层。 */
    const payloadOf = (response: unknown): Record<string, unknown> => {
        const outer = (response as { data?: unknown } | null | undefined)?.data ?? response;
        if (!outer || typeof outer !== 'object') return {};
        const data = (outer as { data?: unknown }).data;
        return data && typeof data === 'object' && !Array.isArray(data)
            ? data as Record<string, unknown>
            : outer as Record<string, unknown>;
    };
    /** 歌曲卡标题：平台给的 rec_desc 已经把种子（「听「X」的人也在听」）或昵称填好，原样用。 */
    const cardTitleOf = (response: unknown): string => {
        const payload = payloadOf(response);
        const info = (payload.card_info && typeof payload.card_info === 'object' ? payload.card_info : {}) as Record<string, unknown>;
        return textOf(payload.rec_desc ?? info.card_title ?? payload.card_title ?? payload.title);
    };
    const songItemsOf = (raws: Array<Record<string, unknown>>): FoliumSourceExploreItem[] => raws
        .map(raw => song(raw))
        .filter(item => Boolean(item.id))
        .map(item => ({ kind: 'song' as const, song: item }));
    const songSection = (id: string, title: string, items: FoliumSourceExploreItem[]): FoliumSourceExploreSection => ({
        id, title, items, form: 'song-grid',
    });

    /**
     * 个性化歌曲卡流：每轮先抽 12 张卡（固定四张 + 各类随机，随机部分避开上一轮），
     * 再一张一栏、标题原样用平台 rec_desc。平台每次请求都给新的 seed/歌曲，所以 `round`
     * 递增就是下拉加载的下一批新卡。栏 id 带轮次（kugou-card-r<round>-<id>）以便宿主编追加；
     * 标题在非首轮带一个零宽标记，让宿主的 inKeptOrder 把它当新标题、按 push 顺序排。
     */
    const readCardStream = async (round: number): Promise<FoliumSourceExploreSection[]> => {
        const picked = pickCardRound(lastPicks);
        lastPicks = new Set(picked.filter(cardId => !CARD_ALWAYS_SET.has(cardId)));
        const reads = await mapLimited(picked, CARD_STREAM_CONCURRENCY, async cardId => {
            try {
                const response = await request('top_card', { card_id: cardId, pagesize: CARD_STREAM_SONGS });
                const title = cardTitleOf(response);
                const items = songItemsOf(listOf(response).slice(0, CARD_STREAM_SONGS));
                return title && items.length > 0 ? { cardId, title, items } : null;
            } catch (error) {
                console.warn('[KugouExplore] card failed', cardId, error instanceof Error ? error.message : error);
                return null;
            }
        });
        // 零宽字符完全不可见：每张卡标题带一个按轮次变化的标记（每轮多一个），于是宿主的
        // inKeptOrder 把这些卡当作新标题、按这里 push 的顺序（card_id 升序）排列并追加，
        // 视觉标题不变，且相邻两轮 id 相同的卡标题也不同、不会被宿主的 standsOn 误判为同一栏。
        const mark = '\u200B'.repeat(round);
        return reads
            .filter((entry): entry is NonNullable<typeof entry> => entry !== null)
            .map(entry => songSection(`kugou-card-r${round}-${entry.cardId}`, `${mark}${entry.title}`, entry.items));
    };

    /** 推荐歌单：恢复原来的 row-fit 单栏——special_recommend 的歌单卡片，指上去露前三首。 */
    const readRecommendPlaylist = async (): Promise<FoliumSourceExploreSection | null> => {
        try {
            const response = await request('explore_recommend');
            const raws = listOf(response).slice(0, RECOMMEND_LIMIT);
            const previews = await mapLimited(raws, RANK_PREVIEW_CONCURRENCY, raw => (
                readCollectionPreview(textOf(raw['global_collection_id']), RECOMMEND_PREVIEW)
            ));
            const items = raws
                .map((raw, index) => {
                    const lines = toPreviewLines(previews[index] ?? [], RECOMMEND_PREVIEW);
                    const hook = lines[0]?.title ? `今天从《${lines[0].title}》听起` : undefined;
                    return asCollectionItem(collection(raw, 'playlist'), hook, lines);
                })
                .filter((item): item is FoliumSourceExploreItem => item !== null);
            return items.length > 0 ? { id: 'recommend', title: '推荐歌单', items, form: 'row-fit' } : null;
        } catch (error) {
            console.warn('[KugouExplore] recommend failed', error instanceof Error ? error.message : error);
            return null;
        }
    };

    return {
        async getFeed(_cursor?: string): Promise<FoliumSourceExplorePage> {
            // 有 cursor 就是下拉：只追加下一轮歌曲卡，不再重读首屏那些固定栏目。
            if (_cursor) {
                const round = Math.max(2, Number(_cursor) || 2);
                return { sections: await readCardStream(round), nextCursor: String(round + 1) };
            }
            // 从头读才是刷新：丢掉音源侧按天/按卡的曲目缓存，保证拿到的是平台现在给的一批。
            deps.invalidate?.();
            const sections: FoliumSourceExploreSection[] = [];
            /** 预览前三首用的行内歌曲（rank_list 有些版本直接带回来） */
            const inlineSongs = (raw: Record<string, unknown>): Array<Record<string, unknown>> => {
                for (const key of ['songs', 'songlist', 'song_list', 'list']) {
                    const value = raw[key];
                    if (Array.isArray(value)) return value as Array<Record<string, unknown>>;
                }
                return [];
            };

            /* 1) 每日推荐：整栏歌曲铺成两列四行的网格。 */
            try {
                const daily = await virtual.daily();
                const items: FoliumSourceExploreItem[] = daily.songs
                    .filter(song => Boolean(song.id))
                    .map(song => ({ kind: 'song', song }));
                if (items.length > 0) sections.push({ id: 'daily', title: '每日推荐', items, form: 'song-grid' });
            } catch (error) {
                console.warn('[KugouExplore] daily failed', error instanceof Error ? error.message : error);
            }

            /* 2) 猜你喜欢：同样用纯歌曲网格，不再是单张大卡。 */
            try {
                const guess = await virtual.guess();
                const items: FoliumSourceExploreItem[] = guess.songs
                    .filter(song => Boolean(song.id))
                    .map(song => ({ kind: 'song', song }));
                if (items.length > 0) sections.push({ id: 'guess', title: '猜你喜欢', items, form: 'song-grid' });
            } catch (error) {
                console.warn('[KugouExplore] guess failed', error instanceof Error ? error.message : error);
            }

            /* 3) 排行榜：每榜一张卡，副标题是前三首 */
            try {
                const rankResponse = await request('rank_list', { plat: 2, withsong: 1, parentid: 0 });
                const ranks = listOf(rankResponse)
                    .map(raw => ({
                        id: textOf(raw['rankid'] ?? raw['rank_id'] ?? raw['id']),
                        name: textOf(raw['rankname'] ?? raw['rank_name'] ?? raw['name']),
                        cover: textOf(raw['imgurl'] ?? raw['album_img_9'] ?? raw['img'] ?? raw['pic'])
                            .replace('{size}', '240'),
                        playCount: numberOf(raw['play_times'] ?? raw['play_count'] ?? raw['total_play_count'] ?? raw['playcount']),
                        trackCount: numberOf(raw['songcount'] ?? raw['song_count'] ?? raw['total']),
                        update: textOf(raw['update_frequency'] ?? raw['updateFrequency'] ?? raw['update_type']),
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
                    const lines = toPreviewLines(preview, want);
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

            /* 4) 推荐歌单：row-fit 单栏（指上去露前三首）。 */
            const recommend = await readRecommendPlaylist();
            if (recommend) sections.push(recommend);

            /* 5) 个性化歌曲卡流：一张一栏、标题原样用 rec_desc；新歌速递与主题类也由这里的卡给出。 */
            sections.push(...await readCardStream(1));

            console.info('[KugouExplore] feed built', sections.map(section => `${section.id}:${section.items.length}`).join(' > '));
            return {
                sections,
                refreshReadsAnew: true,
                // 栏位顺序由这里给：宿主不要按它记住的旧标题顺序再排一遍。
                keepsOrder: true,
                nextCursor: '2',
            };
        },
    };
};
