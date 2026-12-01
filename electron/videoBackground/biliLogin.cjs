'use strict';

const { getRaw, getJson } = require('./biliHttp.cjs');
const { cookieValue } = require('./biliClient.cjs');

// electron/videoBackground/biliLogin.cjs
// 扫码登录：申请二维码 → 轮询状态 → 成功后把 Set-Cookie 与跳转地址里的字段拼成 cookie 串。
// 只负责拿到 cookie，存哪儿由调用方决定（见 biliCredential.cjs）。

const LOGIN_COOKIE_KEYS = ['SESSDATA', 'bili_jct', 'DedeUserID', 'DedeUserID__ckMd5', 'sid'];

const rawQueryValue = (url, key) => {
    try {
        return new URL(String(url)).searchParams.get(key) || '';
    } catch {
        return '';
    }
};

/** Set-Cookie 可能是字符串或数组，统一拆成字段表。 */
const cookieFieldsOf = (headers) => {
    const fields = new Map();
    const raw = headers['set-cookie'];
    const list = Array.isArray(raw) ? raw : raw ? [raw] : [];
    for (const line of list) {
        const first = String(line).split(';')[0];
        const index = first.indexOf('=');
        if (index <= 0) continue;
        const name = first.slice(0, index).trim();
        const value = first.slice(index + 1).trim();
        if (name) fields.set(name, value);
    }
    return fields;
};

/**
 * @param {{client: ReturnType<typeof import('./biliClient.cjs').createBiliClient>, log?: Function}} options
 */
const createBiliLogin = ({ client, log = () => {} }) => {
    const generate = async () => {
        const json = await getJson('https://passport.bilibili.com/x/passport-login/web/qrcode/generate');
        const data = (json && json.data) || {};
        if (!json || json.code !== 0 || !data.qrcode_key || !data.url) {
            throw new Error(`qr-${(json && json.code) || '?'}: ${(json && json.message) || 'unknown'}`);
        }
        return { key: String(data.qrcode_key), url: String(data.url) };
    };

    /**
     * 轮询一次。
     * @returns {Promise<{state: 'waiting' | 'scanned' | 'confirmed' | 'expired' | 'error', message?: string, cookie?: string}>}
     */
    const poll = async (key) => {
        const query = `qrcode_key=${encodeURIComponent(String(key || ''))}`;
        const res = await getRaw(
            `https://passport.bilibili.com/x/passport-login/web/qrcode/poll?${query}`,
        );
        let json;
        try {
            json = JSON.parse(res.body.toString('utf8'));
        } catch {
            return { state: 'error', message: 'bad-json' };
        }
        const data = (json && json.data) || {};
        const code = Number(data.code);
        if (!json || json.code !== 0) return { state: 'error', message: String((json && json.message) || 'unknown') };

        // 0 成功，86101 未扫码，86090 已扫码未确认，86038 过期。
        if (code === 86101) return { state: 'waiting' };
        if (code === 86090) return { state: 'scanned' };
        if (code === 86038) return { state: 'expired' };
        if (code !== 0) return { state: 'error', message: String(data.message || code) };

        const fields = cookieFieldsOf(res.headers);
        for (const name of LOGIN_COOKIE_KEYS) {
            if (fields.has(name)) continue;
            const fromUrl = rawQueryValue(data.url, name);
            if (fromUrl) fields.set(name, fromUrl);
        }
        if (!fields.has('SESSDATA')) {
            return { state: 'error', message: '登录成功但没拿到 SESSDATA' };
        }

        // 把当前会话的指纹带过去，免得登录前后被当成两台设备。
        try {
            const session = await client.getSession();
            const buvid = cookieValue(session && session.cookie, 'buvid3');
            if (buvid && !fields.has('buvid3')) fields.set('buvid3', buvid);
        } catch {
            /* 拿不到指纹也能登录 */
        }

        const cookie = [...fields.entries()].map(([name, value]) => `${name}=${value}`).join('; ');
        return { state: 'confirmed', cookie };
    };

    /** 用现有 cookie 确认登录态；刚粘完 cookie 时用。 */
    const verify = async () => {
        try {
            const session = await client.getSession(true);
            return { ok: true, loggedIn: session.loggedIn, uname: session.uname, vip: session.vip };
        } catch (error) {
            log('[videoBackground] 确认 B 站登录态失败', error);
            return { ok: false, loggedIn: false, uname: '', vip: false };
        }
    };

    return { generate, poll, verify };
};

module.exports = { createBiliLogin, cookieFieldsOf, LOGIN_COOKIE_KEYS };
