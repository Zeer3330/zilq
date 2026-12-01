import type { SongResult } from '../../../types';
import { getPlaybackSongKey } from '../../../utils/appPlaybackGuards';

// src/library/core/karaoke/karaokeFeed.ts
// K 歌推荐区的分批规则（纯函数，不碰网络与 DOM）。四个池：酷狗最近播放、酷狗我喜欢、网易云最近播放、
// 网易云我喜欢。每批每池取 `PER_POOL` 首（合计 40），下一批提前算好；相邻批去重，池取空后重洗再用。
// 商业软件（酷狗唱唱的推荐页）就是这个节奏：一次进 40 首，往下拉继续 40，拉到池底重新打散。

/** 每池每批取几首。 */
export const PER_POOL = 10;
/** 一批总共几首。 */
export const PER_BATCH = PER_POOL * 4;

/** 池的来源：平台 + 类型。 */
export type KaraokePoolKey = 'kugou:recent' | 'kugou:liked' | 'netease:recent' | 'netease:liked';
/** 四个池的固定顺序：相邻批混排时按它轮转，酷狗与网易云交替出现。 */
export const POOL_ORDER: readonly KaraokePoolKey[] = ['kugou:recent', 'netease:recent', 'kugou:liked', 'netease:liked'];

export type KaraokePools = Partial<Record<KaraokePoolKey, readonly SongResult[]>>;

/** 一首歌在池里的身份：播放器那套跨来源唯一键（平台 + mediaId）。 */
const keyOfSong = (song: SongResult): string => getPlaybackSongKey(song);

/** 洗牌（Fisher–Yates）。传 `random` 是为了测试可复现；线上用 Math.random。 */
const shuffled = <T,>(items: readonly T[], random: () => number): T[] => {
    const out = [...items];
    for (let i = out.length - 1; i > 0; i -= 1) {
        const j = Math.floor(random() * (i + 1));
        [out[i], out[j]] = [out[j], out[i]];
    }
    return out;
};

export type BatchPlan = {
    /** 这一批的歌，池间轮转混排（不是先 10 首酷狗再 10 首网易云）。 */
    songs: SongResult[];
    /** 与 songs 一一对应：这首歌实际来自哪个池，用来显示真实来源，不靠行号猜。 */
    sources: (KaraokePoolKey | null)[];
    /** 每池还剩多少没发过。 */
    remaining: Record<KaraokePoolKey, number>;
    /** 这一轮里已经发完、下一批要重洗的池。 */
    recycle: KaraokePoolKey[];
};

/**
 * 算下一批。
 *
 * `used` 是「上一批」发过的歌（用于相邻批不重复）；`shuffledPools` 是每个池当前这一轮的打散结果，
 * 调用方持有它，取完一轮后由这里返回 `recycle` 让调用方重洗。池里全是同一位歌手也不做额外限制：
 * 推荐区只保证「不重复」与「四池均匀」，人工干预留给用户自己的「不感兴趣」。
 */
export const nextBatch = ({
    pools,
    used,
    cursor,
    random = Math.random,
}: {
    pools: KaraokePools;
    /** 上一批发过的歌（同 id 不再发）。 */
    used: readonly SongResult[];
    /** 每池已经发到第几首（这一轮内）。 */
    cursor: Partial<Record<KaraokePoolKey, number>>;
    random?: () => number;
}): { plan: BatchPlan; cursor: Partial<Record<KaraokePoolKey, number>> } => {
    const usedKeys = new Set(used.map(keyOfSong));
    const picked: Partial<Record<KaraokePoolKey, SongResult[]>> = {};
    const nextCursor: Partial<Record<KaraokePoolKey, number>> = { ...cursor };
    const recycle: KaraokePoolKey[] = [];
    const remaining = {} as Record<KaraokePoolKey, number>;

    for (const pool of POOL_ORDER) {
        const list = pools[pool] ?? [];
        const take: SongResult[] = [];
        let at = nextCursor[pool] ?? 0;
        let wrapped = false;
        while (take.length < PER_POOL && list.length > 0) {
            if (at >= list.length) {
                if (wrapped) break;
                wrapped = true;
                at = 0;
                recycle.push(pool);
            }
            const song = list[at];
            at += 1;
            // 池已经绕过一圈（池底重洗）就不再按上一批去重：否则小池（如少于 10 首）永远发不满一批。
            if (!wrapped && usedKeys.has(keyOfSong(song))) continue;
            if (take.some(item => keyOfSong(item) === keyOfSong(song))) continue;
            take.push(song);
        }
        nextCursor[pool] = at;
        picked[pool] = take;
        remaining[pool] = Math.max(0, list.length - take.length);
    }

    // 池间轮转混排：每轮各池取一首，顺序按 POOL_ORDER 打散一次，避免固定「酷狗 → 网易云」的节律。
    const songs: SongResult[] = [];
    const sources: (KaraokePoolKey | null)[] = [];
    const spread = shuffled(POOL_ORDER, random);
    for (let round = 0; round < PER_POOL; round += 1) {
        for (const pool of spread) {
            const song = picked[pool]?.[round];
            if (song) {
                songs.push(song);
                sources.push(pool);
            }
        }
    }

    return { plan: { songs, sources, remaining, recycle }, cursor: nextCursor };
};

/** 池齐不齐：四个池都空说明两个平台都没登录或都没数据，界面该显示空态而不是「加载中」。 */
export const poolsEmpty = (pools: KaraokePools): boolean => POOL_ORDER.every(pool => (pools[pool] ?? []).length === 0);
