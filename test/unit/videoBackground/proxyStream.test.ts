import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// test/unit/videoBackground/proxyStream.test.ts
// 视频背景的本地流代理：跟随上游 302、主地址坏了换备用地址、把 HTML 页当失败、缓存落盘前的校验。

const require = createRequire(import.meta.url);
const { createBiliProxy } = require('../../../electron/videoBackground/biliProxy.cjs');
const { openRequestFinal, downloadToFile } = require('../../../electron/videoBackground/biliHttp.cjs');

const BODY = Buffer.from('0123456789abcdef'.repeat(64));

let upstream: http.Server;
let upstreamBase = '';

beforeAll(async () => {
    upstream = http.createServer((req, res) => {
        const url = new URL(req.url || '/', 'http://127.0.0.1');
        if (url.pathname === '/video') {
            res.writeHead(206, {
                'Content-Type': 'video/mp4',
                'Accept-Ranges': 'bytes',
                'Content-Range': `bytes 0-${BODY.length - 1}/${BODY.length}`,
                'Content-Length': String(BODY.length),
            });
            res.end(BODY);
            return;
        }
        if (url.pathname === '/redirect') {
            res.writeHead(302, { Location: '/video' });
            res.end('<html>go</html>');
            return;
        }
        if (url.pathname === '/blocked') {
            res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
            res.end('<html>rate limited</html>');
            return;
        }
        res.writeHead(404, { 'Content-Type': 'text/html' });
        res.end('<html>missing</html>');
    });
    await new Promise<void>((resolve) => upstream.listen(0, '127.0.0.1', resolve));
    const address = upstream.address();
    upstreamBase = `http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}`;
});

afterAll(async () => {
    await new Promise<void>((resolve) => upstream.close(() => resolve()));
});

const getThroughProxy = (rawUrl: string, range = 'bytes=0-15') => new Promise<{ status: number; type: string; body: string }>((resolve, reject) => {
    const target = new URL(rawUrl);
    const req = http.request({
        hostname: target.hostname,
        port: target.port,
        path: `${target.pathname}${target.search}`,
        headers: { Range: range },
    }, (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('end', () => resolve({
            status: res.statusCode || 0,
            type: String(res.headers['content-type'] || ''),
            body: Buffer.concat(chunks).toString('latin1'),
        }));
    });
    req.on('error', reject);
    req.end();
});

describe('流代理跟随上游跳转', () => {
    it('主地址 302 到真视频：跟过去拿到字节', async () => {
        const proxy = createBiliProxy({ log: () => {} });
        const port = await proxy.start();
        try {
            const token = proxy.registerRemote(`${upstreamBase}/redirect`, null, []);
            const result = await getThroughProxy(`http://127.0.0.1:${port}${token}`);
            expect(result.status).toBe(206);
            expect(result.type).toBe('video/mp4');
            expect(result.body).toBe(BODY.toString('latin1'));
        } finally {
            proxy.close();
        }
    });

    it('主地址回落成 HTML 页：换备用地址', async () => {
        const proxy = createBiliProxy({ log: () => {} });
        const port = await proxy.start();
        try {
            const token = proxy.registerRemote(`${upstreamBase}/blocked`, null, [`${upstreamBase}/redirect`]);
            const result = await getThroughProxy(`http://127.0.0.1:${port}${token}`);
            expect(result.status).toBe(206);
            expect(result.body).toBe(BODY.toString('latin1'));
        } finally {
            proxy.close();
        }
    });

    it('主地址 404：换备用，备用也跳转一次', async () => {
        const proxy = createBiliProxy({ log: () => {} });
        const port = await proxy.start();
        try {
            const token = proxy.registerRemote(`${upstreamBase}/missing`, null, [`${upstreamBase}/redirect`]);
            const result = await getThroughProxy(`http://127.0.0.1:${port}${token}`);
            expect(result.status).toBe(206);
        } finally {
            proxy.close();
        }
    });

    it('主地址和备用都不可用：502，不把 HTML 页当视频回给页面', async () => {
        const proxy = createBiliProxy({ log: () => {} });
        const port = await proxy.start();
        try {
            const token = proxy.registerRemote(`${upstreamBase}/blocked`, null, [`${upstreamBase}/blocked`]);
            const result = await getThroughProxy(`http://127.0.0.1:${port}${token}`);
            expect(result.status).toBe(502);
            expect(result.body).toBe('');
        } finally {
            proxy.close();
        }
    });
});

describe('openRequestFinal / downloadToFile', () => {
    it('相对 Location 按上一层地址解析', async () => {
        const { res, url } = await openRequestFinal(`${upstreamBase}/redirect`);
        res.resume();
        expect(url).toBe(`${upstreamBase}/video`);
        expect(res.statusCode).toBe(206);
    });

    it('落盘前挡掉 HTML 页，不留文件', async () => {
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'folia-mv-'));
        const file = path.join(dir, 'broken.m4s');
        await expect(downloadToFile(`${upstreamBase}/blocked`, file)).rejects.toThrow(/download-http-200/);
        expect(fs.existsSync(file)).toBe(false);
        fs.rmSync(dir, { recursive: true, force: true });
    });
});
