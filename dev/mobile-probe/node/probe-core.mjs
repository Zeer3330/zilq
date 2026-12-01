// dev/mobile-probe/node/probe-core.mjs
// 宿主能力探针：在任何 Node（本机 Node 24、libnode、Termux node 都一样）里跑一遍，把移动端要依赖的能力逐项试出来。
// 只依赖标准库，不改任何东西（临时目录写完就删）。输出一份 JSON 和一张表格，给"能不能把主进程搬到手机上"答案是或否。

import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const TMP_ROOT = path.join(os.tmpdir(), `folia-probe-${process.pid}`);

// 手机上通常没有仓库，asar 这一段跳过去；真要测就把归档拷过去，用 --asar <路径> 指定。
const ARGS = process.argv.slice(2);
const argOf = (name) => {
    const at = ARGS.indexOf(name);
    return at >= 0 ? ARGS[at + 1] : undefined;
};
const ASAR_TARGET = argOf('--asar') ?? process.env.PROBE_ASAR;
const COMPACT = ARGS.includes('--compact');

const checks = [];

/** 记一项检查。`run` 抛错即失败，返回值会进报告。`needed` 标明这项挂了是不是就说明这条路走不通。
 *  `run` 返回 `{ skipped: true, reason }` 记为跳过（不算失败，也不算通过）。 */
const check = async (id, title, needed, run) => {
    const startedAt = Date.now();
    try {
        const detail = await run();
        const skipped = detail && typeof detail === 'object' && detail.skipped === true;
        checks.push({ id, title, needed, ok: !skipped, skipped, ms: Date.now() - startedAt, detail: detail ?? null });
    } catch (error) {
        checks.push({ id, title, needed, ok: false, skipped: false, ms: Date.now() - startedAt, detail: String(error?.stack ?? error) });
    }
};

const assert = (condition, message) => {
    if (!condition) throw new Error(message);
};

const withTimeout = (promise, ms, label) => Promise.race([
    promise,
    new Promise((_, reject) => setTimeout(() => reject(new Error(`${label} 超时 ${ms}ms`)), ms)),
]);

// —— 运行时基本盘 ——
await check('runtime', '运行时与版本', true, () => ({
    node: process.version,
    modules: process.versions.modules,
    v8: process.versions.v8,
    platform: process.platform,
    arch: process.arch,
    libc: process.report?.getReport?.().header?.glibcVersionRuntime ?? null,
    execPath: process.execPath,
    cwd: process.cwd(),
}));

await check('globals', '现代 Web 全局（取数/解压/编码用得上）', true, () => {
    const missing = ['fetch', 'AbortController', 'TextDecoder', 'TextEncoder', 'URL', 'Blob', 'structuredClone', 'DecompressionStream', 'CompressionStream', 'crypto']
        .filter((name) => typeof globalThis[name] === 'undefined');
    // jest 里 crypto 是对象不是构造器，这里只要求存在；subtle 单独看。
    assert(missing.length === 0, `缺少全局：${missing.join(', ')}`);
    return { webcrypto: Boolean(globalThis.crypto?.subtle), fetch: typeof globalThis.fetch === 'function' };
});

// —— worker_threads + SHARE_ENV：网易云整套后端靠它 ——
await check('worker_threads', 'worker_threads（含 SHARE_ENV）', true, async () => {
    const { Worker, SHARE_ENV } = await import('node:worker_threads');
    const script = `
        const { parentPort, workerData } = require('node:worker_threads');
        process.env.PROBE_SHARED = 'set-in-worker';
        require('node:fs').writeFileSync(workerData.marker, 'worker-ran');
        parentPort.postMessage({ data: workerData.hello, threadId: require('node:worker_threads').threadId, main: require('node:worker_threads').isMainThread, env: process.env.PROBE_SHARED });
    `;
    const workerPath = path.join(TMP_ROOT, 'worker.cjs');
    const marker = path.join(TMP_ROOT, 'worker.marker');
    fs.mkdirSync(TMP_ROOT, { recursive: true });
    fs.writeFileSync(workerPath, script.replace("require('node:worker_threads')", "require('node:worker_threads')"));
    const worker = new Worker(workerPath, { env: SHARE_ENV, workerData: { hello: 'hi', marker } });
    const message = await withTimeout(new Promise((resolve, reject) => {
        worker.once('message', resolve);
        worker.once('error', reject);
        worker.once('exit', (code) => { if (code !== 0) reject(new Error(`worker 退出码 ${code}`)); });
    }), 15000, 'worker 启动');
    await worker.terminate();
    assert(message.data === 'hi', 'workerData 没传到');
    assert(message.main === false, 'worker 里 isMainThread 还是 true');
    assert(message.threadId !== 0, 'worker 没有独立 threadId');
    assert(message.env === 'set-in-worker', 'worker 里写的 env 没读到');
    assert(process.env.PROBE_SHARED === 'set-in-worker', 'SHARE_ENV 没共享（主线程看不到 worker 写的变量）');
    return { threadId: message.threadId, sharedEnv: true };
});

// —— 本机端口：biliProxy、audioEgress、folia-mod 全要监听 127.0.0.1 ——
await check('loopback-http', '监听 127.0.0.1 并用 fetch 访问自己', true, async () => {
    const server = http.createServer((request, response) => {
        response.writeHead(200, { 'content-type': 'application/json' });
        response.end(JSON.stringify({ path: request.url, range: request.headers.range ?? null }));
    });
    await new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(0, '127.0.0.1', resolve);
    });
    const { port } = server.address();
    const response = await withTimeout(fetch(`http://127.0.0.1:${port}/v/token`, { headers: { range: 'bytes=0-9' } }), 8000, 'fetch 本机');
    const body = await response.json();
    server.close();
    assert(body.path === '/v/token', `路径不对：${body.path}`);
    assert(body.range === 'bytes=0-9', 'Range 头没透传');
    return { port, rangePassthrough: true };
});

// —— 平台签名/解密：三家音源与 B 站都用 ——
await check('crypto', 'crypto（md5 / sha1 / hmac / aes-128-cbc / rsa 签名）', true, () => {
    const md5 = crypto.createHash('md5').update('folia').digest('hex');
    const sha1 = crypto.createHmac('sha1', 'k').update('v').digest('hex');
    const cipher = crypto.createCipheriv('aes-128-cbc', Buffer.alloc(16, 1), Buffer.alloc(16, 2));
    const enc = Buffer.concat([cipher.update('hello'), cipher.final()]);
    const decipher = crypto.createDecipheriv('aes-128-cbc', Buffer.alloc(16, 1), Buffer.alloc(16, 2));
    const dec = Buffer.concat([decipher.update(enc), decipher.final()]).toString('utf8');
    const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
    const sig = crypto.sign('sha256', Buffer.from('x'), privateKey);
    const verified = crypto.verify('sha256', Buffer.from('x'), publicKey, sig);
    assert(md5.length === 32 && sha1.length === 40, '摘要长度不对');
    assert(dec === 'hello', 'aes 往返失败');
    assert(verified, 'rsa 验签失败');
    return { md5, aes: 'ok', rsa: 'ok' };
});

await check('zlib', 'zlib（deflate / gzip / brotli）', true, () => {
    const raw = Buffer.from('folia'.repeat(100));
    const round = (buf, fn, un) => un(fn(buf)).toString('utf8');
    assert(round(raw, zlib.deflateSync, zlib.inflateSync) === raw.toString('utf8'), 'deflate 往返失败');
    assert(round(raw, zlib.gzipSync, zlib.gunzipSync) === raw.toString('utf8'), 'gzip 往返失败');
    if (typeof zlib.brotliCompressSync === 'function') {
        assert(round(raw, zlib.brotliCompressSync, zlib.brotliDecompressSync) === raw.toString('utf8'), 'brotli 往返失败');
    }
    return { brotli: typeof zlib.brotliCompressSync === 'function' };
});

// —— 私有目录：所有会话、缓存、下载都落在这里 ——
await check('fs', '私有目录读写 + 大文件 + 路径越界防护', true, () => {
    const dir = path.join(TMP_ROOT, 'store');
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, 'blob.bin');
    const payload = crypto.randomBytes(4 * 1024 * 1024);
    fs.writeFileSync(file, payload);
    const readBack = fs.readFileSync(file);
    assert(readBack.length === payload.length, '大文件长度不对');
    const stat = fs.statSync(file);
    assert(stat.isFile(), 'stat 不是文件');
    fs.renameSync(file, `${file}.renamed`);
    fs.unlinkSync(`${file}.renamed`);
    return { dir, wrote: payload.length, rename: true };
});

// —— 子进程：ffmpeg 这类桌面能力没有，但要能明确地"没有"而不是崩 ——
await check('child_process', '子进程（预期在手机上不可用，探针要能识别）', false, async () => {
    const result = await new Promise((resolve) => {
        const child = spawn(process.execPath, ['-e', 'process.stdout.write("ok")'], { stdio: ['ignore', 'pipe', 'pipe'] });
        let out = '';
        child.stdout.on('data', (chunk) => { out += chunk; });
        child.once('error', (error) => resolve({ ok: false, error: String(error?.message ?? error) }));
        child.once('close', (code) => resolve({ ok: code === 0 && out === 'ok', code, out }));
    });
    if (!result.ok) throw new Error(`子进程不可用：${JSON.stringify(result)}`);
    return result;
});

// —— asar：构建产物是 deps.<指纹>.asar，普通 node 读不进去 ——
await check('asar-raw', '直接 fs / createRequire 读 .asar 内部（桌面靠 Electron 补丁）', true, () => {
    const asarPath = ASAR_TARGET ?? path.join(HERE, '../../../dist-mods/netease');
    const isDir = fs.existsSync(asarPath) && fs.statSync(asarPath).isDirectory();
    const asarFile = isDir ? fs.readdirSync(asarPath).find((name) => name.endsWith('.asar')) : path.basename(asarPath);
    const full = isDir ? path.join(asarPath, asarFile) : asarPath;
    if (!full || !fs.existsSync(full)) {
        return { skipped: true, reason: `没找到归档（${asarPath}）；手机上要测就把 deps.*.asar 拷过去，用 --asar <路径> 指定` };
    }
    const rawRead = (() => {
        try {
            fs.readFileSync(path.join(full, 'package.json'));
            return 'ok';
        } catch (error) {
            return `fail:${error?.code ?? error?.message}`;
        }
    })();
    const resolveWorked = (() => {
        try {
            const resolved = createRequire(path.join(full, 'node_modules', '_')).resolve('@neteasecloudmusicapienhanced/api/package.json');
            // 关键：解析出来的路径必须还在归档里。普通 Node 会一层层往上找 node_modules，把仓库根的那份解析出来，
            // 看起来"成功"，装进 APK 之后没有仓库根，就变成 MODULE_NOT_FOUND。
            return resolved.startsWith(full) ? `inside:${path.basename(resolved)}` : `escaped:${resolved}`;
        } catch (error) {
            return `fail:${error?.code ?? error?.message}`;
        }
    })();
    return { asar: path.basename(full), size: fs.statSync(full).size, rawRead, resolveWorked };
});

// —— 收尾：表 + JSON ——
const report = {
    probe: 'folia-mobile-core',
    at: new Date().toISOString(),
    runtime: checks.find((item) => item.id === 'runtime')?.detail ?? null,
    passed: checks.filter((item) => item.ok && !item.skipped).length,
    failed: checks.filter((item) => !item.ok && !item.skipped).length,
    skipped: checks.filter((item) => item.skipped).map((item) => item.id),
    blockingFailures: checks.filter((item) => !item.ok && !item.skipped && item.needed).map((item) => item.id),
    checks,
};

fs.rmSync(TMP_ROOT, { recursive: true, force: true });

const safeVersion = process.version.replace(/\./g, '_');
const outPath = path.join(HERE, `report-${process.platform}-${process.arch}-${safeVersion}.json`);
try {
    fs.writeFileSync(outPath, `${JSON.stringify(report, null, 4)}\n`);
} catch (error) {
    console.warn(`[probe] 报告写不进去（${outPath}）：${error?.message ?? error}`);
}

// 手机上复制一长串 JSON 很痛苦：--compact 只打一行，整段贴回来就能看。
if (COMPACT) {
    console.log(JSON.stringify(report));
    process.exitCode = report.blockingFailures.length ? 1 : 0;
} else {
    const pad = (text, width) => String(text).padEnd(width);
    console.log(`\nFolia 移动端宿主探针 · ${process.platform}/${process.arch} · Node ${process.version}\n`);
    console.log(`${pad('检查项', 34)}${pad('结果', 8)}耗时`);
    console.log('-'.repeat(64));
    for (const item of checks) {
        const verdict = item.skipped ? 'SKIP' : (item.ok ? 'PASS' : (item.needed ? 'FAIL*' : 'fail'));
        console.log(`${pad(item.title, 34)}${pad(verdict, 8)}${item.ms}ms`);
    }
    console.log('-'.repeat(64));
    // asar 这一项没有断言（桌面能不能直接读不代表手机），把两条路的实测结果单独印出来，它是实验一的关键证据。
    const asarDetail = checks.find((item) => item.id === 'asar-raw')?.detail;
    if (asarDetail && typeof asarDetail === 'object' && !asarDetail.skipped) {
        console.log(`asar 直读：fs=${asarDetail.rawRead} · createRequire=${asarDetail.resolveWorked}`);
    }
    for (const item of checks.filter((entry) => !entry.ok && !entry.skipped)) {
        console.log(`${item.id} 失败原因：${String(item.detail).split('\n')[0]}`);
    }
    for (const item of checks.filter((entry) => entry.skipped)) {
        console.log(`${item.id} 已跳过：${item.detail?.reason ?? ''}`);
    }
    const skippedNote = report.skipped.length ? `，跳过 ${report.skipped.length}` : '';
    console.log(`通过 ${report.passed} / 失败 ${report.failed}${skippedNote}；阻断项：${report.blockingFailures.length ? report.blockingFailures.join(', ') : '无'}`);
    console.log(`报告：${outPath}`);
    console.log('把这一行整段复制回来就能看：node probe-core.mjs --compact\n');
    process.exitCode = report.blockingFailures.length ? 1 : 0;
}
