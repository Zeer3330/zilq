'use strict';

const http = require('node:http');
const fs = require('node:fs');
const { randomUUID } = require('node:crypto');

const { openRequestFinal } = require('./biliHttp.cjs');

// electron/videoBackground/biliProxy.cjs
// 本地流代理：renderer 拿到的永远是 http://127.0.0.1:<port>/v/<token>，
// 由这里补上 B 站要的 Referer/UA 并透传 Range。远程地址不直接交给页面，
// 一来页面带不了 Referer，二来地址会过期，token 过期后重新解析即可。

const TOKEN_TTL_MS = 2 * 60 * 60 * 1000;

/** 只认没有账号信息的 http(s) 地址，备用地址也走这一条。 */
const isFetchableUrl = (raw) => {
    try {
        const parsed = new URL(raw);
        return (parsed.protocol === 'http:' || parsed.protocol === 'https:') && !parsed.username && !parsed.password;
    } catch {
        return false;
    }
};

const parseRange = (header, size) => {
    const match = /^bytes=(\d*)-(\d*)$/.exec(String(header || '').trim());
    if (!match) return null;
    const startText = match[1];
    const endText = match[2];
    let start;
    let end;
    if (startText === '' && endText === '') return null;
    if (startText === '') {
        // bytes=-N：最后 N 字节
        const length = Number(endText);
        if (!Number.isFinite(length) || length <= 0) return null;
        start = Math.max(0, size - length);
        end = size - 1;
    } else {
        start = Number(startText);
        end = endText === '' ? size - 1 : Number(endText);
    }
    if (!Number.isFinite(start) || !Number.isFinite(end) || start > end || start >= size) return null;
    return { start, end: Math.min(end, size - 1) };
};

/**
 * 起一个只监听 127.0.0.1 的流代理。
 * @param {{log?: (message: string, error?: unknown) => void}} [options]
 */
const createBiliProxy = (options = {}) => {
    const log = options.log || (() => {});
    const remoteTokens = new Map();
    const localTokens = new Map();
    let server = null;
    let port = 0;

    const sweep = () => {
        const now = Date.now();
        for (const [token, entry] of remoteTokens) if (entry.expiresAt < now) remoteTokens.delete(token);
        for (const [token, entry] of localTokens) if (entry.expiresAt < now) localTokens.delete(token);
    };

    // 各家 MV 的防盗链头不同（B 站是 UA + Referer，音乐平台自己的域名也有讲究）：注册时把渲染层
    // 交来的头留下，代理取流时透传。只收合法、有限数量的字符串头，别让页面塞进畸形头。
    const extraHeadersOf = (headers) => {
        if (!headers || typeof headers !== 'object' || Array.isArray(headers)) return {};
        return Object.fromEntries(Object.entries(headers)
            .filter(([name, value]) => /^[A-Za-z0-9-]+$/.test(name) && typeof value === 'string' && value.length <= 8192)
            .slice(0, 16));
    };

    const registerRemote = (remoteUrl, headers, backupUrls) => {
        const token = randomUUID();
        const primary = String(remoteUrl);
        // 备用地址去重、只留和主地址同类的 http(s)，别让页面借这个通道把代理变成任意抓取器。
        const backups = Array.isArray(backupUrls)
            ? backupUrls
                .filter(url => typeof url === 'string' && url && url !== primary && isFetchableUrl(url))
                .slice(0, 4)
            : [];
        remoteTokens.set(token, {
            url: primary,
            // 同一条轨的备用地址：主地址取不到（3xx 跟不下去、403、落在限流页）时按顺序换。
            backups,
            headers: extraHeadersOf(headers),
            expiresAt: Date.now() + TOKEN_TTL_MS,
        });
        return `/v/${token}`;
    };

    const registerLocal = (filePath) => {
        const token = randomUUID();
        localTokens.set(token, { filePath: String(filePath), expiresAt: Date.now() + TOKEN_TTL_MS });
        return `/l/${token}`;
    };

    const serveLocal = (req, res, entry) => {
        let stat;
        try {
            stat = fs.statSync(entry.filePath);
        } catch {
            res.writeHead(404).end();
            return;
        }
        const range = parseRange(req.headers.range, stat.size);
        const headers = {
            'Content-Type': 'video/mp4',
            'Accept-Ranges': 'bytes',
            'Cache-Control': 'no-store',
        };
        if (!range) {
            res.writeHead(200, { ...headers, 'Content-Length': String(stat.size) });
            if (req.method === 'HEAD') {
                res.end();
                return;
            }
            fs.createReadStream(entry.filePath).on('error', () => res.destroy()).pipe(res);
            return;
        }
        res.writeHead(206, {
            ...headers,
            'Content-Length': String(range.end - range.start + 1),
            'Content-Range': `bytes ${range.start}-${range.end}/${stat.size}`,
        });
        if (req.method === 'HEAD') {
            res.end();
            return;
        }
        fs.createReadStream(entry.filePath, { start: range.start, end: range.end })
            .on('error', () => res.destroy())
            .pipe(res);
    };

    const serveRemote = async (req, res, entry) => {
        // 注册时留下的头先放进去；浏览器的 Range 最后写，分段是页面的播放器说了算。
        const headers = { ...extraHeadersOf(entry.headers) };
        if (req.headers.range) headers.Range = req.headers.range;
        // 主地址 + 备用地址，一条一条试：B 站播放地址偶尔落到会 302 的镜像或直接 403，
        // 同一条轨的 backupUrl 往往就是好的。
        const sources = [entry.url, ...(entry.backups || [])];
        let lastStatus = 0;
        for (const source of sources) {
            if (res.destroyed || req.destroyed) return;
            let upstream;
            let finalUrl = source;
            try {
                const opened = await openRequestFinal(source, headers, 30000);
                upstream = opened.res;
                finalUrl = opened.url;
            } catch (error) {
                log('[videoBackground] 代理取流失败', error);
                continue;
            }
            const status = upstream.statusCode || 0;
            const contentType = String(upstream.headers['content-type'] || '').toLowerCase();
            // 等着上游的这段时间里页面可能已经走了（切歌、关小窗）：别再把一条没人要的流读到底。
            if (res.destroyed) {
                upstream.destroy();
                return;
            }
            // 3xx 没跟到底、或者落回来的是 HTML（重定向页 / 限流页），都算这条地址不可用。
            if (status >= 300 || contentType.includes('text/html')) {
                lastStatus = status;
                upstream.resume();
                log(`[videoBackground] 播放地址不可用 ${status} ${contentType || 'no-type'}，换下一条`);
                continue;
            }
            if (finalUrl !== source) log(`[videoBackground] 播放地址跳转后取流 ${new URL(finalUrl).host}`);
            const passthrough = {};
            for (const name of ['content-type', 'content-length', 'content-range', 'accept-ranges', 'etag', 'last-modified']) {
                const value = upstream.headers[name];
                if (value) passthrough[name] = Array.isArray(value) ? value.join(', ') : value;
            }
            res.writeHead(status === 206 ? 206 : 200, {
                'Content-Type': 'video/mp4',
                'Accept-Ranges': 'bytes',
                'Cache-Control': 'no-store',
                ...passthrough,
            });
            if (req.method === 'HEAD') {
                upstream.resume();
                res.end();
                return;
            }
            upstream.on('error', () => res.destroy());
            upstream.pipe(res);
            return;
        }
        res.writeHead(lastStatus === 403 || lastStatus === 404 ? lastStatus : 502).end();
    };

    const handle = (req, res) => {
        const url = new URL(req.url || '/', 'http://127.0.0.1');
        sweep();
        if (req.method !== 'GET' && req.method !== 'HEAD') {
            res.writeHead(405).end();
            return;
        }
        const remote = remoteTokens.get(url.pathname.replace(/^\/v\//, ''));
        if (url.pathname.startsWith('/v/')) {
            if (!remote) {
                res.writeHead(410).end();
                return;
            }
            void serveRemote(req, res, remote);
            return;
        }
        const local = localTokens.get(url.pathname.replace(/^\/l\//, ''));
        if (url.pathname.startsWith('/l/')) {
            if (!local) {
                res.writeHead(410).end();
                return;
            }
            serveLocal(req, res, local);
            return;
        }
        res.writeHead(404).end();
    };

    const start = () => new Promise((resolve, reject) => {
        if (server) {
            resolve(port);
            return;
        }
        server = http.createServer(handle);
        server.on('error', reject);
        server.listen(0, '127.0.0.1', () => {
            const address = server.address();
            port = typeof address === 'object' && address ? address.port : 0;
            resolve(port);
        });
    });

    const close = () => {
        if (!server) return;
        server.close();
        server = null;
        port = 0;
        remoteTokens.clear();
        localTokens.clear();
    };

    return { start, close, registerRemote, registerLocal, port: () => port };
};

module.exports = { createBiliProxy, parseRange };
