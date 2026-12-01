// dev/mobile-probe/node/probe-deps.mjs
// 实验一里最硬的一段：构建产物 des.<指纹>.asar 里的网易云包，在"没有 Electron asar 补丁"的 Node 里能不能跑起来。
// 两条路各试一遍：
//   A 直读 —— 桌面版的做法（createRequire 指向 .asar 内的路径），普通 Node 期望失败；
//   B 解包 —— 把 asar 解到临时目录再从那里 require，期望成功。
// 验证 B 之后，真的把 dist-mods/netease/worker.cjs 起起来（worker_threads + SHARE_ENV + 本机端口），问一次 /login/status。
// 用法：node dev/mobile-probe/node/probe-deps.mjs [--keep] [--timeout 90000]

import { createRequire } from 'node:module';
import { Worker, SHARE_ENV } from 'node:worker_threads';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '../../..');
const SOURCE_DIR = path.join(REPO, 'dist-mods/netease');
const args = process.argv.slice(2);
const keep = args.includes('--keep');
const timeoutMs = Number(args[args.indexOf('--timeout') + 1]) || 90000;

const say = (line = '') => console.log(line);
const fail = (message) => { console.error(`[deps] ${message}`); process.exitCode = 1; };

const asarFile = fs.existsSync(SOURCE_DIR)
    ? fs.readdirSync(SOURCE_DIR).find((name) => name.endsWith('.asar'))
    : null;
if (!asarFile) {
    fail(`没有找到 dist-mods/netease/*.asar，先跑 npm run sources:build`);
    process.exit(1);
}
const asarPath = path.join(SOURCE_DIR, asarFile);
say(`asan: ${path.relative(REPO, asarPath)} (${(fs.statSync(asarPath).size / 1024 / 1024).toFixed(1)} MB)`);

// —— A 直读：只在 Electron 里成立 ——
const PACKAGE = '@neteasecloudmusicapienhanced/api';
const directResolve = (() => {
    try {
        const resolved = createRequire(path.join(asarPath, 'node_modules', '_')).resolve(`${PACKAGE}/package.json`);
        // 必须在归档里才算成功；普通 Node 会往上找到仓库根的 node_modules，是"看起来成功"的假象。
        return resolved.startsWith(asarPath) ? { ok: true, resolved } : { ok: false, escaped: resolved };
    } catch (error) {
        return { ok: false, error: `${error?.code ?? 'ERR'} ${error?.message?.split('\n')[0] ?? ''}` };
    }
})();
say(`A 直读 createRequire(.asar/...)：${directResolve.ok ? 'ok' : 'fail'}${directResolve.escaped ? `（逃出归档，解析到仓库里的 ${path.relative(REPO, directResolve.escaped)}）` : ''}${directResolve.error ? `（${directResolve.error}）` : ''}`);

// —— B 解包：手机上要走的这条 ——
const workDir = path.join(os.tmpdir(), `folia-deps-probe-${process.pid}`);
fs.rmSync(workDir, { recursive: true, force: true });
fs.mkdirSync(workDir, { recursive: true });
const unpacked = path.join(workDir, 'deps');

let packageRoot = null;
try {
    const asar = await import('@electron/asar').catch(() => null);
    if (!asar) throw new Error('本机没有 @electron/asar（它在 electron-builder 的依赖里）');
    const startedAt = Date.now();
    asar.extractAll(asarPath, unpacked);
    say(`B 解包：${Date.now() - startedAt}ms → ${unpacked}`);

    const requireFromUnpacked = createRequire(path.join(unpacked, 'node_modules', '_'));
    const manifest = requireFromUnpacked.resolve(`${PACKAGE}/package.json`);
    packageRoot = path.dirname(manifest);
    say(`B 解析包位置：${path.relative(unpacked, packageRoot)}`);
    const entered = requireFromUnpacked(PACKAGE);
    say(`B require 包入口：${typeof entered} / keys=${Object.keys(entered).length}`);
} catch (error) {
    fail(`B 解包路径失败：${error?.stack ?? error}`);
}

// —— 真的跑一次网易云 worker ——
if (packageRoot) {
    const workerPath = path.join(SOURCE_DIR, 'worker.cjs');
    say(`\n启动 worker：${path.relative(REPO, workerPath)}（worker_threads + SHARE_ENV）`);
    const worker = new Worker(workerPath, { env: SHARE_ENV, workerData: { packageRoot } });
    const lines = [];
    const startedAt = Date.now();

    const ask = (payload) => new Promise((resolve, reject) => {
        const id = Math.random();
        const onMessage = (message) => {
            if (message?.type === 'log') {
                lines.push(String(message.args?.join(' ')).slice(0, 200));
                return;
            }
            if (message?.type === 'result' && message.id === id) {
                worker.off('message', onMessage);
                message.ok ? resolve(message.value) : reject(new Error(JSON.stringify(message.error)));
            }
        };
        worker.on('message', onMessage);
        worker.postMessage({ ...payload, type: payload.type, id });
    });

    try {
        const value = await Promise.race([
            ask({ type: 'start', host: '127.0.0.1' }),
            new Promise((_, reject) => setTimeout(() => reject(new Error(`worker start 超时 ${timeoutMs}ms`)), timeoutMs)),
        ]);
        say(`worker 拉起成功：${((Date.now() - startedAt) / 1000).toFixed(1)}s，端口 ${value?.port}`);
        const response = await fetch(`http://127.0.0.1:${value.port}/login/status`);
        // 只记形状，不记内容：响应里可能带登录态（账号 id / 昵称）。
        const body = await response.json().catch(() => null);
        say(`GET /login/status → ${response.status}，code=${body?.data?.code ?? '?'}，有登录态=${Boolean(body?.data?.account?.id)}`);
        say(`会话数：${(await ask({ type: 'diagnostics' }))?.startup?.length ?? 0} 条启动记录`);
    } catch (error) {
        fail(`worker 拉起失败：${error?.message ?? error}`);
        if (lines.length) say(`worker 日志（末尾 8 行）：\n${lines.slice(-8).join('\n')}`);
    } finally {
        await worker.terminate();
    }
}

if (!keep) fs.rmSync(workDir, { recursive: true, force: true });
else say(`\n保留解包结果：${unpacked}`);

say('\n结论：B 成立 = 手机的 Node 侧只需要"首次启动解包 deps.*.asar"，不需要 asar 补丁。');
