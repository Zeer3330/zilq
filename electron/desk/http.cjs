// electron/desk/http.cjs
// 探索台出网：主进程直连平台接口，自己带 Cookie。
//
// 与宿主的 provider 完全分开：这里发的请求不经过 Omni、不带宿主会话、不受模组额度限制，
// 风控记在用户自己填的账号上——所以超时、重试都要克制（单次 12s，不自动重试）。

'use strict';

const UA_DESKTOP =
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36';

/**
 * 发一次请求并解析 JSON。失败抛带人话的错误（页面直接显示）。
 */
async function requestJson(url, options = {}) {
    const {
        method = 'GET',
        headers = {},
        body,
        cookie,
        timeoutMs = 12_000,
        referer,
    } = options;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    let response;
    try {
        response = await fetch(url, {
            method,
            headers: {
                'User-Agent': UA_DESKTOP,
                Accept: 'application/json, text/plain, */*',
                ...(referer ? { Referer: referer } : {}),
                ...(cookie ? { Cookie: cookie } : {}),
                ...(body ? { 'Content-Type': 'application/json' } : {}),
                ...headers,
            },
            ...(body ? { body: typeof body === 'string' ? body : JSON.stringify(body) } : {}),
            signal: controller.signal,
        });
    } catch (error) {
        clearTimeout(timer);
        const message = error?.name === 'AbortError' ? `请求超时（${Math.round(timeoutMs / 1000)}s）` : error?.message || '网络错误';
        throw new Error(message);
    }
    clearTimeout(timer);

    const text = await response.text();
    if (!response.ok) throw new Error(`HTTP ${response.status}：${text.slice(0, 120)}`);
    try {
        return JSON.parse(text);
    } catch {
        throw new Error('平台返回的不是 JSON（可能被风控页拦住）');
    }
}

module.exports = { requestJson, UA_DESKTOP };
