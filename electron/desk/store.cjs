// electron/desk/store.cjs
// 探索台的平台凭据：只放在本机 userData 下，和宿主的登录态完全分开。
//
// 为什么分开：探索台要按自己的账号取平台网关数据（推荐/乐库/搜索），
// 而宿主的 provider 会话是它自己的、模组与页面都拿不到 cookie。
// 这里存的就是用户给探索台自己的 Cookie 串，一个平台一条。
//
// 文件是 0600；不写日志、不下发渲染层（渲染层只知道「有没有」）。

'use strict';

const fs = require('node:fs');
const path = require('node:path');

const FILE_NAME = 'desk-accounts.json';

/** 形状：{ [platform]: { cookie, nickname?, savedAt } } */
const empty = () => ({});

const createDeskStore = ({ app }) => {
    const file = () => path.join(app.getPath('userData'), FILE_NAME);

    const read = () => {
        try {
            const parsed = JSON.parse(fs.readFileSync(file(), 'utf8'));
            return parsed && typeof parsed === 'object' ? parsed : empty();
        } catch {
            return empty();
        }
    };

    const write = (data) => {
        const target = file();
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.writeFileSync(target, JSON.stringify(data, null, 2), { mode: 0o600 });
        try { fs.chmodSync(target, 0o600); } catch { /* Windows 上尽力而为 */ }
    };

    return {
        /** 渲染层用的摘要：有没有凭据、什么时候存的、昵称。绝不带 cookie。 */
        summary() {
            const all = read();
            return Object.fromEntries(Object.entries(all).map(([platform, value]) => [
                platform,
                { saved: Boolean(value && value.cookie), nickname: value?.nickname ?? null, savedAt: value?.savedAt ?? null },
            ]));
        },

        /** 主进程内部取 cookie（只给 desk 的请求层用）。 */
        cookieOf(platform) {
            const value = read()[platform];
            return typeof value?.cookie === 'string' && value.cookie.trim() ? value.cookie.trim() : null;
        },

        save(platform, cookie, nickname) {
            const all = read();
            const text = String(cookie ?? '').trim();
            if (!text) {
                delete all[platform];
                write(all);
                return;
            }
            all[platform] = { cookie: text, nickname: nickname ? String(nickname) : null, savedAt: Date.now() };
            write(all);
        },

        clear(platform) {
            const all = read();
            delete all[platform];
            write(all);
        },
    };
};

module.exports = { createDeskStore };
