// electron/desk/index.cjs
// 探索台的服务层：把平台客户端、凭据存储和缓存拼在一起，交给 main 注册成 IPC。
//
// 对渲染层的约定：只返回纯数据（JSON 可序列化），错误抛 Error，message 是能直接显示的中文。

'use strict';

const { createDeskStore } = require('./store.cjs');
const kugou = require('./kugou.cjs');
const netease = require('./netease.cjs');

const PLATFORMS = new Map([
    [kugou.id, kugou],
    [netease.id, netease],
]);

/** 首页缓存：同一个平台 60 秒内只打一次接口，切页签不重复请求。 */
const HOME_TTL_MS = 60_000;

const createDeskService = ({ app }) => {
    const store = createDeskStore({ app });
    const homeCache = new Map(); // platform -> { at, value }

    const platformOf = (id) => {
        const platform = PLATFORMS.get(String(id));
        if (!platform) throw new Error(`探索台还没有接入这个平台：${String(id)}`);
        return platform;
    };

    /** 带 Cookie 的首页：有凭据就带上，失败一次后不重试（风控归用户账号）。 */
    const loadHome = async (id) => {
        const platform = platformOf(id);
        const cached = homeCache.get(platform.id);
        if (cached && Date.now() - cached.at < HOME_TTL_MS) return cached.value;

        const cookie = store.cookieOf(platform.id);
        const raw = await platform.home(cookie);
        const value = {
            platform: platform.id,
            label: platform.label,
            // 两个平台的块名不一样，统一成界面用的三块
            playlists: raw.playlists ?? raw.recommend ?? [],
            ranks: raw.ranks ?? [],
            songs: raw.songs ?? [],
            failures: raw.failures ?? [],
            personalized: Boolean(cookie),
        };
        homeCache.set(platform.id, { at: Date.now(), value });
        return value;
    };

    return {
        /** 各平台凭据摘要（不含 cookie 本身）。 */
        accounts: () => store.summary(),

        saveAccount(id, cookie) {
            const platform = platformOf(id);
            store.save(platform.id, cookie);
            homeCache.delete(platform.id);
            return store.summary();
        },

        clearAccount(id) {
            const platform = platformOf(id);
            store.clear(platform.id);
            homeCache.delete(platform.id);
            return store.summary();
        },

        async home(id) {
            return loadHome(id);
        },

        async collection(id, collectionId, kind) {
            const platform = platformOf(id);
            const cookie = store.cookieOf(platform.id);
            const songs = await platform.collection(String(collectionId), cookie, kind);
            return { platform: platform.id, id: String(collectionId), songs };
        },

        async search(id, keyword) {
            const platform = platformOf(id);
            const text = String(keyword ?? '').trim();
            if (!text) return { platform: platform.id, keyword: '', songs: [] };
            const songs = await platform.search(text, store.cookieOf(platform.id));
            return { platform: platform.id, keyword: text, songs };
        },

        /** 设置/首页用：哪些平台可用（后面加 QQ 时只改这里和客户端文件）。 */
        platforms: () => [...PLATFORMS.values()].map(platform => ({ id: platform.id, label: platform.label })),
    };
};

module.exports = { createDeskService };
