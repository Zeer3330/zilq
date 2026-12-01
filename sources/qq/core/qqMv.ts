import type { FoliumSourceMvItem, FoliumSourceMvPlayUrl, FoliumSourcePage } from '@folia/folium';
import { originalQqCover } from './qqCovers';
import { requestQqLite } from './qqLyricProvider';
import { requestQq } from './qqTransport';

// sources/qq/core/qqMv.ts
// QQ 音乐的 MV（video.mv@1）：搜片匿名直连 musicu 的精简版客户端（DoSearchForQQMusicLite 的 search_type 4，
// 和匿名搜歌同一套 comm，qqLyricProvider 的 requestQqLite），取播放地址走后端 `/mv/url`（带会话的
// music.stream.MvUrlProxy.GetMvUrls，只交真的有链接的 mp4 档）。挑 MV 作视频背景用。

/** 上游精简版搜索最多收 60 个字、一页 20 条（和匿名搜歌同一条界线，翻页才对得上）。 */
const QQ_MV_SEARCH_MAX_KEYWORD_LENGTH = 60;
const QQ_MV_SEARCH_MAX_PAGE_SIZE = 20;

type Fields = Record<string, unknown>;
const fieldsOf = (value: unknown): Fields | undefined => (
    value && typeof value === 'object' && !Array.isArray(value) ? value as Fields : undefined
);

// 2026-11 实测的 item_mv 条目：vid（播放地址的 id）、mvname、singername、duration 秒、pic、play_count。
const normalizeQqMv = (raw: unknown): FoliumSourceMvItem | null => {
    const item = fieldsOf(raw);
    if (!item) return null;
    const vid = typeof item.vid === 'string' ? item.vid.trim() : '';
    const title = String(typeof item.mvname === 'string' ? item.mvname : '').trim();
    if (!vid || !title) return null;
    // singername 可能是「A、B」这样拼起来的一串，拆开给各个歌手。
    const artists = String(item.singername ?? '')
        .split(/[、,&/]/).map(name => name.trim()).filter(Boolean);
    const durationSeconds = Number(item.duration);
    const playCount = Number(item.play_count);
    const cover = typeof item.pic === 'string' ? originalQqCover(item.pic) : '';
    return {
        id: vid,
        title,
        artists,
        ...(cover ? { coverUrl: cover } : {}),
        ...(Number.isFinite(durationSeconds) && durationSeconds > 0 ? { durationMs: Math.round(durationSeconds * 1000) } : {}),
        ...(Number.isFinite(playCount) && playCount > 0 ? { playCount } : {}),
    };
};

/** 按 offset 翻页搜 MV（search_type 4）。被上游拒绝（2001 这类）时抛出去，不回空清单。 */
export const searchQqMvs = async (
    query: string,
    limit: number,
    offset: number,
): Promise<FoliumSourcePage<FoliumSourceMvItem>> => {
    const keyword = query.trim().slice(0, QQ_MV_SEARCH_MAX_KEYWORD_LENGTH);
    if (!keyword) return { items: [], hasMore: false, nextOffset: offset };

    const pageSize = Math.max(1, Math.min(limit, QQ_MV_SEARCH_MAX_PAGE_SIZE));
    const page = Math.floor(Math.max(0, offset) / pageSize) + 1;
    // 参数形状和匿名搜歌（searchQQSongs）同一份，只换 search_type：4 是 MV（2026-11 实测 item_mv）。
    const data = await requestQqLite('DoSearchForQQMusicLite', 'music.search.SearchCgiService', {
        search_id: String(
            Math.floor(
                Math.random() * 100000000000000 + Date.now() % 86400000,
            ),
        ),
        remoteplace: 'search.android.keyboard',
        query: keyword,
        search_type: 4,
        num_per_page: pageSize,
        page_num: page,
        highlight: 0,
        nqc_flag: 0,
        page_id: 1,
        grp: 1,
    });
    const body = fieldsOf(data?.body);
    const rawItems: unknown[] = Array.isArray(body?.item_mv) ? body.item_mv : [];
    const items = rawItems.map(normalizeQqMv).filter((item): item is FoliumSourceMvItem => item !== null);
    return {
        items,
        // 有条目被正规化丢掉时不能把「还有下一页」误判成没有：按上游给了几条算。
        hasMore: rawItems.length === pageSize,
        nextOffset: offset + rawItems.length,
    };
};

/**
 * 一支 MV 的播放地址（`/mv/url`）。回答只交真的有链接的 mp4 档，`quality` 是上游的 filetype 档
 * （数字越大越高；10/20/30 匿名可播，40/50 要登录）：拿得到就取最高的一档，`quality`（画质上限）暂不参与
 * 挑档（filetype 对应的高度上游没给，档位映射等设置做画质上限时再对）。
 */
export const getQqMvPlayUrl = async (vid: string): Promise<FoliumSourceMvPlayUrl | null> => {
    const id = vid.trim();
    if (!id) return null;
    const body = await requestQq<{ files?: unknown }>('mv_url', { vid: id });
    const files = (Array.isArray(body?.files) ? body.files : [])
        .map((raw): { quality: number; url: string } | null => {
            const file = fieldsOf(raw);
            if (!file) return null;
            const quality = Number(file.quality);
            // 上游 `urls` 前两条常常只是裸 host（`http://mv6.music.tc.qq.com/`），拿去播放只会拿到空页面；
            // 真正的文件地址在后面几条，有路径。优先 https（网页端不会被混合内容拦）。
            const urls = (Array.isArray(file.urls) ? file.urls : [])
                .filter((value): value is string => {
                    if (typeof value !== 'string' || !/^https?:\/\//.test(value)) return false;
                    try {
                        return new URL(value).pathname.length > 1;
                    } catch {
                        return false;
                    }
                });
            const url = urls.find(candidate => candidate.startsWith('https://')) ?? urls[0];
            return Number.isFinite(quality) && url ? { quality, url } : null;
        })
        .filter((file): file is { quality: number; url: string } => file !== null)
        .sort((a, b) => b.quality - a.quality);
    const best = files[0];
    return best ? { url: best.url } : null;
};
