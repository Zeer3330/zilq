'use strict';

const http = require('node:http');
const https = require('node:https');
const fs = require('node:fs');

// electron/videoBackground/biliHttp.cjs
// 主进程侧的最小 HTTP 工具。B 站要求 UA + Referer，播放地址还要透传 Range，
// 这些都是 renderer 里做不到的，所以取流一律走这里。

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) '
    + 'Chrome/131.0.0.0 Safari/537.36';
const REFERER = 'https://www.bilibili.com/';

const transportOf = (url) => (url.protocol === 'https:' ? https : http);

/** 发一次请求，回原始流。调用方自己消费 res（代理透传 Range 用）。 */
const openRequest = (rawUrl, headers = {}, timeoutMs = 20000) => new Promise((resolve, reject) => {
    let parsed;
    try {
        parsed = new URL(rawUrl);
    } catch (error) {
        reject(error);
        return;
    }
    const secure = parsed.protocol === 'https:';
    const req = transportOf(parsed).request({
        protocol: parsed.protocol,
        hostname: parsed.hostname,
        port: parsed.port || (secure ? 443 : 80),
        path: `${parsed.pathname}${parsed.search}`,
        method: 'GET',
        headers: { 'User-Agent': UA, Referer: REFERER, ...headers },
    }, (res) => resolve(res));
    req.setTimeout(timeoutMs, () => req.destroy(new Error('bili-timeout')));
    req.on('error', reject);
    req.end();
});

const REDIRECT_CODES = new Set([301, 302, 303, 307, 308]);
/** 跳转最多跟几跳；B 站的 302 一般一跳就到，多了就是环。 */
const MAX_REDIRECT_HOPS = 4;

/**
 * 跟着 3xx 走到底，返回最终响应和最终地址。
 * 播放地址里有一部分（`zz*.yirujs.com` 这类第三方镜像）先回 302 再给内容，
 * 不跟的话拿到的是那页空 HTML，媒体元素直接报错。
 */
const openRequestFinal = async (rawUrl, headers = {}, timeoutMs = 20000, maxHops = MAX_REDIRECT_HOPS) => {
    let current = rawUrl;
    for (let hop = 0; hop <= maxHops; hop += 1) {
        const res = await openRequest(current, headers, timeoutMs);
        const status = res.statusCode || 0;
        const location = res.headers.location;
        if (!REDIRECT_CODES.has(status) || !location) return { res, url: current };
        res.resume();
        let next;
        try {
            next = new URL(location, current).toString();
        } catch {
            return { res, url: current };
        }
        // 只跟 http(s)：代理不能因为一个 Location 被带去别的协议。
        if (!/^https?:/i.test(next)) return { res, url: current };
        current = next;
    }
    // 跳个不停就当这条地址坏了，调用方会换下一条。
    throw new Error('too-many-redirects');
};

/** 收完整 body。 */
const getRaw = async (rawUrl, headers = {}, timeoutMs = 20000) => {
    const res = await openRequest(rawUrl, headers, timeoutMs);
    const chunks = [];
    for await (const chunk of res) chunks.push(chunk);
    return { status: res.statusCode || 0, headers: res.headers || {}, body: Buffer.concat(chunks) };
};

const getJson = async (rawUrl, headers = {}, timeoutMs) => {
    const res = await getRaw(rawUrl, headers, timeoutMs);
    const text = res.body.toString('utf8');
    if (res.status >= 400) throw new Error(`http-${res.status}: ${text.slice(0, 160)}`);
    try {
        return JSON.parse(text);
    } catch {
        throw new Error(`bad-json: ${text.slice(0, 160)}`);
    }
};

/** 把远端流写进文件，返回字节数。失败时删掉半截文件，别留个坏缓存。 */
const downloadToFile = async (rawUrl, filePath, headers = {}) => {
    const { res } = await openRequestFinal(rawUrl, headers, 60000);
    const status = res.statusCode || 0;
    const contentType = String(res.headers['content-type'] || '').toLowerCase();
    // 跟不下去的 3xx、风控/限流回的 HTML 页都不能当视频存下来，否则这条缓存永远放不出来。
    if (status >= 300 || contentType.includes('text/html')) {
        res.resume();
        throw new Error(`download-http-${status || 'html'}`);
    }
    const expected = Number(res.headers['content-length']) || 0;
    const out = fs.createWriteStream(filePath);
    let bytes = 0;
    try {
        await new Promise((resolve, reject) => {
            res.on('data', (chunk) => {
                bytes += chunk.length;
            });
            res.on('error', reject);
            out.on('error', reject);
            out.on('finish', resolve);
            res.pipe(out);
        });
        // 断在半截的流不算成功，不然缓存放出来就是卡住或者花屏。
        if (expected && bytes !== expected) throw new Error(`download-truncated-${bytes}/${expected}`);
    } catch (error) {
        await new Promise((resolve) => out.close(resolve));
        try {
            fs.rmSync(filePath, { force: true });
        } catch {
            /* 删不掉也留着，调用方会看到不完整的大小 */
        }
        throw error;
    }
    return bytes;
};

module.exports = { UA, REFERER, openRequest, openRequestFinal, getRaw, getJson, downloadToFile };
