// electron/desk/netease.cjs
// 网易云：探索台的数据源之一。
//
// 用 `/api/` 老接口（要 Referer 就能用），不做 weapi 那套 AES+RSA：
//   · 搜索走 `/api/cloudsearch/pc`——**不要用 `/api/search/get/web`**：
//     带登录 Cookie 时那个接口固定回 405「操作频繁」，匿名才正常（实测 2026-11）；
//   · 推荐/新歌/榜单匿名就能出，带 Cookie 才能拿到个人化的那部分。

'use strict';

const { requestJson } = require('./http.cjs');

const BASE = 'https://music.163.com';
const REFERER = 'https://music.163.com';
const APPVER = '3.1.43.205627';

const plain = (value) => String(value ?? '').replace(/<\/?[a-z][^>]*>/gi, '').trim();
const num = (value) => (Number.isFinite(Number(value)) ? Number(value) : 0);

/** 封面统一 https（渲染层 CSP 只放行 https），可带缩图参数 */
const img = (url, size = '240y240') => {
    const text = String(url ?? '').trim();
    if (!text) return null;
    const secure = text.replace(/^http:\/\//i, 'https://');
    return secure.includes('?') ? `${secure}&param=${size}` : `${secure}?param=${size}`;
};

const withParams = (path) => (path.includes('?') ? `${path}&os=pc&appver=${APPVER}` : `${path}?os=pc&appver=${APPVER}`);

async function getJson(path, cookie) {
    const json = await requestJson(`${BASE}${withParams(path)}`, { referer: REFERER, cookie });
    const code = Number(json?.code ?? 200);
    if (code === 301 || code === -460) throw new Error('网易云登录已过期，请重新取 Cookie');
    if (code === 405) throw new Error('网易云提示操作频繁（这个接口对登录态限流），稍后再试或换一个入口');
    if (code !== 200 && code !== 0) throw new Error(`网易云返回 code=${code}${json?.msg ? `（${json.msg}）` : ''}`);
    return json;
}

/** 搜索/榜单/推荐的歌曲字段名不一样，统一成一套 */
const toSong = (raw) => {
    if (!raw) return null;
    const title = plain(raw.name);
    const id = String(raw.id ?? '');
    if (!title || !id) return null;
    const artists = raw.artists ?? raw.ar ?? [];
    const album = raw.album ?? raw.al ?? null;
    const duration = num(raw.duration ?? raw.dt);
    return {
        id,
        title,
        artist: artists.map(item => plain(item?.name)).filter(Boolean).join(' / ') || '未知歌手',
        album: plain(album?.name) || null,
        durationMs: duration > 0 ? duration : null,
        cover: img(album?.picUrl ?? raw.picUrl),
    };
};

const toPlaylist = (raw) => {
    const id = String(raw?.id ?? '');
    const name = plain(raw?.name);
    if (!id || !name) return null;
    return {
        id,
        name,
        cover: img(raw?.picUrl ?? raw?.coverImgUrl, '360y360'),
        playCount: num(raw?.playCount),
        trackCount: num(raw?.trackCount),
        creator: plain(raw?.copywriter ?? raw?.creator?.nickname) || null,
        tag: null,
    };
};

async function home(cookie) {
    const blocks = await Promise.allSettled([
        getJson('/api/personalized/playlist?limit=12', cookie),
        getJson('/api/toplist', cookie),
        getJson('/api/personalized/newsong', cookie),
    ]);
    const failures = [];
    if (blocks[0].status === 'rejected') failures.push('推荐歌单');
    if (blocks[1].status === 'rejected') failures.push('排行榜');
    if (blocks[2].status === 'rejected') failures.push('新歌速递');

    const playlists = blocks[0].status === 'fulfilled' ? (blocks[0].value?.result ?? []).map(toPlaylist).filter(Boolean) : [];
    const ranks = blocks[1].status === 'fulfilled'
        ? (blocks[1].value?.list ?? []).slice(0, 12).map(raw => {
            const id = String(raw?.id ?? '');
            const name = plain(raw?.name);
            if (!id || !name) return null;
            return { id, name, cover: img(raw?.coverImgUrl, '240y240'), updateFrequency: plain(raw?.updateFrequency) || null };
        }).filter(Boolean)
        : [];
    const songs = blocks[2].status === 'fulfilled'
        ? (blocks[2].value?.result ?? []).map(raw => toSong(raw?.song ?? raw)).filter(Boolean).slice(0, 12)
        : [];

    return { playlists, ranks, songs, failures };
}

/** 歌单与榜单在网易云里是同一类对象（id 都是 playlist id），用同一个详情接口 */
async function collection(id, cookie) {
    const json = await getJson(`/api/v6/playlist/detail?id=${encodeURIComponent(id)}&n=1000`, cookie);
    const tracks = json?.playlist?.tracks ?? [];
    return tracks.map(toSong).filter(Boolean);
}

async function search(keyword, cookie) {
    const json = await getJson(`/api/cloudsearch/pc?s=${encodeURIComponent(keyword)}&type=1&limit=30&offset=0`, cookie);
    return (json?.result?.songs ?? []).map(toSong).filter(Boolean);
}

module.exports = { id: 'netease', label: '网易云', home, collection, search };
