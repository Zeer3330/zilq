'use strict';

const { signQuery } = require('./biliSign.cjs');
const { pickVideoTrack, qnOf } = require('./biliTrack.cjs');
const { rankCandidates, toCandidate, stripTags } = require('./biliMatch.cjs');
const { getJson } = require('./biliHttp.cjs');

// electron/videoBackground/biliClient.cjs
// B 站接口的最小客户端：会话（buvid3 + wbi 密钥 + 登录态）、搜索、view、playurl。
// cookie 由外部注入（createBiliClient({ getCookie })），这里不碰凭证存储。

const SEARCH_REFERER = 'https://search.bilibili.com/';

/** B 站图片是 //i0.hdslb.com/...，补上协议头才能直接当 img src。 */
const absoluteCover = (url) => {
    const value = String(url || '');
    if (!value) return '';
    if (value.startsWith('//')) return `https:${value}`;
    if (/^https?:\/\//i.test(value)) return value;
    if (value.startsWith('/')) return `https://www.bilibili.com${value}`;
    return value;
};

/** 从整段 cookie 里挑一个字段（只用来判断有没有登录、有没有 buvid3）。 */
const cookieValue = (raw, name) => {
    const pattern = new RegExp(`(?:^|;\\s*)${name}=([^;]*)`, 'i');
    const match = String(raw || '').match(pattern);
    return match ? match[1].trim() : '';
};

/**
 * @param {{getCookie: () => Promise<string>}} options getCookie 每次现读（凭证库有缓存，不贵）。
 */
const createBiliClient = ({ getCookie }) => {
    let session = null;
    let sessionAt = 0;

    const buildSession = async () => {
        const loginCookie = await getCookie();
        let cookie = loginCookie;

        // 没有 buvid3 时搜索接口会直接 -412（风控），先要一份指纹 cookie。
        // 用户自己带了 buvid3 就别动，那个和账号绑着。
        if (!cookieValue(cookie, 'buvid3')) {
            try {
                const spi = await getJson('https://api.bilibili.com/x/frontend/finger/spi');
                const data = spi && spi.data ? spi.data : {};
                if (data.b_3) cookie += `${cookie ? '; ' : ''}buvid3=${data.b_3}`;
                if (data.b_4) cookie += `${cookie ? '; ' : ''}buvid4=${data.b_4}`;
            } catch {
                /* 拿不到也继续，后面可能仍然能搜 */
            }
        }

        let imgKey = '';
        let subKey = '';
        let loggedIn = false;
        let uname = '';
        let vip = false;

        try {
            const nav = await getJson(
                'https://api.bilibili.com/x/web-interface/nav',
                cookie ? { Cookie: cookie } : {},
            );
            const data = (nav && nav.data) || {};
            loggedIn = Boolean(data.isLogin);
            uname = String(data.uname || '');
            vip = Number(data.vipStatus) === 1 || Number(data.vipType) === 2;
            const wbi = data.wbi_img || {};
            imgKey = String(wbi.img_url || '').split('/').pop().split('.')[0];
            subKey = String(wbi.sub_url || '').split('/').pop().split('.')[0];
        } catch {
            /* 同上 */
        }

        return { cookie, imgKey, subKey, loggedIn, uname, vip, hasUserCookie: Boolean(loginCookie) };
    };

    /** 会话缓存 30 分钟；force 用于被风控后重取。 */
    const getSession = async (force = false) => {
        const fresh = session && Date.now() - sessionAt < 30 * 60 * 1000;
        if (!force && fresh) return session;
        session = await buildSession();
        sessionAt = Date.now();
        return session;
    };

    const searchVideos = async (keyword, retried = false) => {
        const current = await getSession();
        const params = {
            search_type: 'video',
            keyword,
            page: 1,
            page_size: 24,
            order: 'totalrank',
        };
        const query = current.imgKey && current.subKey
            ? signQuery(params, current.imgKey, current.subKey)
            : new URLSearchParams(params).toString();

        const json = await getJson(
            `https://api.bilibili.com/x/web-interface/wbi/search/type?${query}`,
            { Cookie: current.cookie, Referer: SEARCH_REFERER },
        );

        // -412：被风控拦了，换一份新会话重试一次。
        if (json && json.code === -412 && !retried) {
            await getSession(true);
            return searchVideos(keyword, true);
        }
        if (!json || json.code !== 0) {
            throw new Error(`search-${json && json.code}: ${(json && json.message) || 'unknown'}`);
        }

        const list = json.data && Array.isArray(json.data.result) ? json.data.result : [];
        return list
            .filter((entry) => entry && entry.type === 'video' && entry.bvid)
            .map((entry) => ({
                bvid: String(entry.bvid),
                title: stripTags(entry.title),
                author: String(entry.author || ''),
                pic: String(entry.pic || ''),
                duration: entry.duration,
                play: entry.play,
            }));
    };

    const getVideoMeta = async (bvid) => {
        const current = await getSession();
        const json = await getJson(
            `https://api.bilibili.com/x/web-interface/view?bvid=${encodeURIComponent(bvid)}`,
            { Cookie: current.cookie },
        );
        if (!json || json.code !== 0) {
            throw new Error(`view-${(json && json.code) || '?'}: ${(json && json.message) || 'unknown'}`);
        }
        const data = json.data || {};
        const cid = data.cid || (Array.isArray(data.pages) && data.pages[0] && data.pages[0].cid);
        if (!cid) throw new Error('view-no-cid');
        return {
            cid: Number(cid),
            title: String(data.title || ''),
            author: String((data.owner && data.owner.name) || ''),
            durationSec: Number(data.duration) || 0,
            cover: String(data.pic || ''),
        };
    };

    /**
     * 取播放地址。首选 DASH 的纯视频轨；拿不到再退 durl（含音轨的整段 mp4，播放时要强制静音）。
     * @returns {Promise<{video: object | null, durl: string | null}>}
     */
    const getPlayUrls = async (bvid, cid, qn, options = {}) => {
        const current = await getSession();
        const base = 'https://api.bilibili.com/x/player/playurl';
        const out = { video: null, durl: null };

        if (!options.durlOnly) {
            try {
                const query = `bvid=${encodeURIComponent(bvid)}&cid=${cid}`
                    + `&fnval=16&fnver=0&fourk=1&qn=${qn}&high_quality=1`;
                const json = await getJson(`${base}?${query}`, { Cookie: current.cookie });
                const tracks = (json && json.data && json.data.dash && json.data.dash.video) || [];
                if (tracks.length) out.video = pickVideoTrack(tracks, qn);
            } catch {
                /* 落到 durl */
            }
        }

        if (options.durlOnly || !out.video) {
            try {
                const query = `bvid=${encodeURIComponent(bvid)}&cid=${cid}`
                    + `&fnval=1&fnver=0&qn=${qn}&platform=html5&high_quality=1`;
                const json = await getJson(`${base}?${query}`, { Cookie: current.cookie });
                const durl = json && json.data && json.data.durl && json.data.durl[0] && json.data.durl[0].url;
                if (durl) out.durl = String(durl);
            } catch {
                /* 什么都没有 */
            }
        }

        return out;
    };

    /** 搜索并排序，返回界面用的候选（含匹配度分项）。 */
    const searchCandidates = async (input = {}) => {
        const keyword = String(input.keyword || '').trim()
            || [input.title, input.artist].filter(Boolean).join(' ').trim();
        if (!keyword) return { ok: true, keyword: '', candidates: [] };
        const items = await searchVideos(keyword);
        const ranked = rankCandidates(items, {
            title: input.title || '',
            artist: input.artist || '',
            durationMs: Number(input.durationMs) || 0,
            ignoreCase: input.ignoreCase !== false,
        });
        return {
            ok: true,
            keyword,
            candidates: ranked.map((entry) => toCandidate(entry, absoluteCover)),
        };
    };

    return {
        getSession,
        searchVideos,
        searchCandidates,
        getVideoMeta,
        getPlayUrls,
        qnOf,
    };
};

module.exports = { createBiliClient, absoluteCover, cookieValue };
