// electron/desk/kugou.cjs
// 酷狗：探索台的数据源之一。
//
// 两条通道，别混：
//   · gateway.kugou.com   PC 端用的接口，appid=1005 + 安卓盐签名，匿名可读，给推荐/榜单/新歌；
//   · mobilecdn.kugou.com  老 v3 接口，不签名，给歌单/榜单曲目与搜索。
//
// 签名实测要点（2026-11，跟音乐管家里那套一致）：
//   md5( SALT + "k=v"按 key 升序拼接 + body + SALT )；clienttime 用毫秒；GET 的 body 段是空串。

'use strict';

const crypto = require('node:crypto');
const { requestJson } = require('./http.cjs');

const SALT = 'OIlwieks28dk2k092lksi2UIkp';
const APPID = 1005;
const CLIENTVER = 20489;
const MID = 'a1b2c3d4e5f60718293a4b5c6d7e8f90';
const GATEWAY = 'https://gateway.kugou.com';
const MOBILE = 'https://mobiles.kugou.com';

const plain = (value) => String(value ?? '').replace(/<\/?[a-z][^>]*>/gi, '').trim();
const num = (value) => (Number.isFinite(Number(value)) ? Number(value) : 0);

/** `{size}` 占位替换 + 强制 https（渲染层 CSP 只放行 https） */
const img = (url, size = 240) => {
    const text = String(url ?? '').trim();
    if (!text) return null;
    return text.replace('{size}', String(size)).replace(/^http:\/\//i, 'https://');
};

const sign = (params, body) => {
    const text = Object.keys(params).sort().map(key => `${key}=${params[key]}`).join('');
    return crypto.createHash('md5').update(`${SALT}${text}${body}${SALT}`).digest('hex');
};

/** 一次 gateway 调用。params 是查询串里参与签名的那些，body 有就 POST。 */
async function gateway({ path, params = {}, body = null, xRouter, kgTid = '434' }) {
    const clienttime = Date.now();
    const signed = {
        appid: APPID,
        clienttime,
        clientver: CLIENTVER,
        dfid: '-',
        mid: MID,
        uuid: '',
        ...params,
    };
    const payload = body ? JSON.stringify(body) : '';
    signed.signature = sign(signed, payload);
    const query = Object.keys(signed).map(key => `${key}=${encodeURIComponent(String(signed[key]))}`).join('&');

    const json = await requestJson(`${GATEWAY}${path}?${query}`, {
        method: body ? 'POST' : 'GET',
        headers: {
            'KG-TID': kgTid,
            ...(xRouter ? { 'x-router': xRouter } : {}),
        },
        ...(body ? { body: payload } : {}),
    });

    const status = String(json?.status ?? '');
    const errcode = String(json?.errcode ?? '0');
    if (status !== '1' && errcode !== '0') {
        throw new Error(`酷狗返回错误 ${json?.error_code ?? json?.errcode ?? '?'}${json?.error ? `（${json.error}）` : ''}`);
    }
    return json;
}

/* ---------------------------- 首页三块 ---------------------------- */

async function recommend() {
    const json = await gateway({
        path: '/v2/special_recommend',
        params: { clienttime: Date.now(), platform: 'pc' },
        xRouter: 'specialrec.service.kugou.com',
        kgTid: '46',
        body: {
            appid: APPID,
            clientver: CLIENTVER,
            u_info: '',
            userid: '0',
            token: '',
            mid: MID,
            clienttime: Date.now(),
            session: '',
            key: '',
            module_id: 1,
            page: 1,
            pagesize: 12,
            apiver: 2,
            platform: 'pc',
            req_multi: 1,
            special_recommend: {
                withtag: 1,
                withsong: 1,
                sort: 3,
                categoryid: 0,
                ugc: 1,
                is_selected: 0,
                withrecommend: 0,
            },
        },
    });
    const list = json?.data?.special_list ?? [];
    return list.map((raw) => {
        const id = String(raw?.specialid ?? '');
        const name = plain(raw?.specialname);
        if (!id || id === '0' || !name) return null;
        const tag = Array.isArray(raw?.abtags) ? plain(raw.abtags[0]?.name ?? raw.abtags[0]?.tag_name) : plain(raw?.abtags);
        return {
            id,
            name,
            cover: img(raw?.flexible_cover ?? raw?.pic ?? raw?.imgurl),
            playCount: num(raw?.play_count),
            trackCount: num(raw?.percount) || num(raw?.collectcount),
            creator: plain(raw?.nickname) || null,
            tag: tag || null,
        };
    }).filter(Boolean);
}

async function ranks() {
    const json = await gateway({
        path: '/ocean/v6/rank/pc_list',
        params: { showtype: 2, withsong: 1, parentid: 0, apiver: 1 },
    });
    const list = json?.data?.info ?? [];
    return list.map((raw) => {
        const id = String(raw?.rankid ?? '');
        const name = plain(raw?.rankname);
        if (!id || !name) return null;
        return { id, name, cover: img(raw?.album_img_9 ?? raw?.imgurl), updateFrequency: plain(raw?.update_frequency) || null };
    }).filter(Boolean);
}

async function newSongs() {
    const json = await gateway({
        path: '/musicadservice/container/v1/newsong_publish',
        params: { page: 1, pagesize: 12 },
        kgTid: '46',
        body: { rank_id: 21608, userid: 0, page: 1, pagesize: 12, tags: [] },
    });
    const list = json?.data ?? [];
    return list.map((raw) => {
        const title = plain(raw?.songname);
        if (!title) return null;
        const authors = Array.isArray(raw?.authors) ? raw.authors : [];
        const artist = authors.map(author => plain(author?.author_name)).filter(Boolean).join(' / ') || '未知歌手';
        const durationMs = num(raw?.timelength) > 0 ? num(raw.timelength) : num(raw?.duration) > 0 ? Math.round(num(raw.duration) * 1000) : null;
        return {
            id: String(raw?.hash ?? raw?.album_audio_id ?? title),
            title,
            artist,
            album: plain(raw?.album_name) || null,
            durationMs,
            cover: img(raw?.pic ?? raw?.album_pic),
        };
    }).filter(Boolean);
}

/** 首页：三块各自降级，一块挂了不影响其它块。 */
async function home() {
    const [rec, rankList, songs] = await Promise.allSettled([recommend(), ranks(), newSongs()]);
    const failures = [];
    if (rec.status === 'rejected') failures.push('今日推荐');
    if (rankList.status === 'rejected') failures.push('排行榜');
    if (songs.status === 'rejected') failures.push('新歌速递');
    return {
        recommend: rec.status === 'fulfilled' ? rec.value : [],
        ranks: rankList.status === 'fulfilled' ? rankList.value : [],
        songs: songs.status === 'fulfilled' ? songs.value : [],
        failures,
    };
}

/* ---------------------------- 歌单 / 榜单曲目 ---------------------------- */

/**
 * 曲目列表。kind：
 *   'special'  主题推荐卡（special_recommend 返回的 specialid）
 *   'rank'     榜单（rankid）
 *   'playlist' 普通歌单（playlistid，乐库以后用）
 * v3 只给 filename（“歌手 - 歌名”），没有结构化字段，只能按第一个 " - " 拆。
 */
async function collection(id, kind = 'special') {
    const routes = {
        special: { endpoint: 'special/song', key: 'specialid' },
        rank: { endpoint: 'rank/song', key: 'rankid' },
        playlist: { endpoint: 'playlist/song', key: 'playlistid' },
    };
    const route = routes[kind] ?? routes.special;
    const url = `${MOBILE}/api/v3/${route.endpoint}?${route.key}=${encodeURIComponent(id)}&page=1&pagesize=100&version=9108`;
    const json = await requestJson(url);
    const list = json?.data?.info ?? [];
    return list.map((raw) => {
        const filename = plain(raw?.filename) || plain(raw?.songname);
        if (!filename) return null;
        const cut = filename.indexOf(' - ');
        const artist = cut > 0 ? filename.slice(0, cut).trim() : '未知歌手';
        const title = cut > 0 ? filename.slice(cut + 3).trim() : filename;
        const seconds = num(raw?.duration);
        return {
            id: String(raw?.hash ?? raw?.album_audio_id ?? title),
            title,
            artist,
            album: plain(raw?.remark) || null,
            durationMs: seconds > 0 ? Math.round(seconds * 1000) : null,
            cover: null,
        };
    }).filter(Boolean);
}

/* ---------------------------- 搜索 ---------------------------- */

async function search(keyword) {
    const url = `${MOBILE}/api/v3/search/song?keyword=${encodeURIComponent(keyword)}&page=1&pagesize=30&showtype=1&version=9108`;
    const json = await requestJson(url);
    const list = json?.data?.info ?? [];
    return list.map((raw) => {
        const title = plain(raw?.songname);
        if (!title) return null;
        const seconds = num(raw?.duration);
        return {
            id: String(raw?.hash ?? raw?.album_audio_id ?? title),
            title,
            artist: plain(raw?.singername) || '未知歌手',
            album: plain(raw?.album_name) || null,
            durationMs: seconds > 0 ? Math.round(seconds * 1000) : null,
            cover: null,
        };
    }).filter(Boolean);
}

module.exports = { id: 'kugou', label: '酷狗', home, collection, search };
