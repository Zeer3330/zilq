// mobile/node/host.mjs
// 手机端的"主进程"：在 APK 内（或桌面上当替身）跑一个只监听 127.0.0.1 的 RPC 服务，
// 把 preload 暴露的方法按 shared/hostApi.json 里登记的通道分派到实现。
// 现阶段实现的是本地文件类（设置、缓存、作品、调试状态），其余显式返回 unsupported，
// 由 /health 与 `--list` 报覆盖率，避免"看着能用其实是静默失败"。
//
// 用法：
//   node mobile/node/host.mjs --data .zilq-mobile-data --port 8790
//   node mobile/node/host.mjs --list        # 打印 69 个 rpc 方法的实现状态

import { createRequire } from 'node:module';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadSource, MOBILE_SOURCE_MODS } from './sources.mjs';

const require = createRequire(import.meta.url);
const HERE = path.dirname(fileURLToPath(import.meta.url));

const args = process.argv.slice(2);
const argOf = (name, fallback) => {
    const at = args.indexOf(name);
    return at >= 0 ? args[at + 1] : fallback;
};

// 仓库根：桌面上是 mobile/node 往上两级；手机上整个仓库被拷进私有目录，用 --repo 指过去。
const REPO = path.resolve(argOf('--repo', path.resolve(HERE, '../..')));

const DATA = path.resolve(argOf('--data', path.join(REPO, '.zilq-mobile-data')));

// Android 没有 /tmp，但 Node 的 os.tmpdir() 在这里会给出 /tmp：网易云的 worker 要往那儿写
// anonymous_token / xeapi_public_key。把 TMPDIR 指到数据目录，worker 用 SHARE_ENV 会继承。
const TMP_DIR = path.join(DATA, 'tmp');
fs.mkdirSync(TMP_DIR, { recursive: true });
process.env.TMPDIR = TMP_DIR;

const PORT = Number(argOf('--port', '8790'));
const LIST_ONLY = args.includes('--list');

const hostApiInitial = readJsonSync(path.join(REPO, 'shared/hostApi.json'), { entries: [] });
const files = {
    settings: path.join(DATA, 'settings.json'),
    downloads: path.join(DATA, 'downloads.json'),
    cacheDir: path.join(DATA, 'cache'),
    covers: path.join(DATA, 'cache/covers'),
    audio: path.join(DATA, 'cache/audio'),
    takes: path.join(DATA, 'karaoke/takes'),
};

const ensureDirs = () => {
    for (const dir of [DATA, files.cacheDir, files.covers, files.audio, files.takes]) {
        fs.mkdirSync(dir, { recursive: true });
    }
};

function readJsonSync(file, fallback) {
    try {
        return JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch {
        return fallback;
    }
}

const readJson = (file, fallback) => {
    try {
        return JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch {
        return fallback;
    }
};

const writeJson = (file, value) => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);
};

const dirSizeOf = (dir) => {
    let total = 0;
    let entries = 0;
    const walk = (current) => {
        let items = [];
        try {
            items = fs.readdirSync(current, { withFileTypes: true });
        } catch {
            return;
        }
        for (const item of items) {
            const full = path.join(current, item.name);
            if (item.isDirectory()) walk(full);
            else {
                entries += 1;
                total += fs.statSync(full).size;
            }
        }
    };
    walk(dir);
    return { bytes: total, entries };
};

/**
 * 方法路径 → 实现。通道名由 shared/hostApi.json 查出来，这里不手写通道：
 * 手写通道最容易犯"名字猜错、于是永远 unsupported"的错，注册时查不到就直接抛。
 */
// 按「方法路径」注册与分派：preload 里有两个方法根本不走 IPC（getPageZoomFactor 之类，kind=local），
// 只按通道分派会把它们判成 unsupported。
const handlers = new Map();
const knownPaths = new Set(hostApiInitial.entries.map((entry) => entry.path));
const wire = (methodPath, fn) => {
    if (!knownPaths.has(methodPath)) throw new Error(`hostApi 里没有这个方法：${methodPath}（拼错了？）`);
    handlers.set(methodPath, fn);
};

// —— 设置：electron-store 的键值语义，落成一个 JSON ——
wire('getSettings', () => readJson(files.settings, {}));
wire('saveSettings', (key, value) => {
    const store = readJson(files.settings, {});
    store[key] = value;
    writeJson(files.settings, store);
    return true;
});

// —— 缓存目录 ——
wire('getCacheDirectory', () => readJson(files.settings, {}).cacheDirectory ?? null);
wire('chooseCacheDirectory', () => null); // 目录选择要原生 SAF，M4 再说
wire('resetCacheDirectory', () => true);

// —— 音频缓存：键 → 文件 ——
const audioFileOf = (key) => path.join(files.audio, String(key).replace(/[^\w.-]/g, '_'));
const audioInfoOf = (key) => {
    const file = audioFileOf(key);
    try {
        const stat = fs.statSync(file);
        return { path: file, size: stat.size, modifiedAt: stat.mtime.toISOString() };
    } catch {
        return null;
    }
};
wire('getAudioCache', (key) => audioInfoOf(key));
wire('hasAudioCache', (key) => audioInfoOf(key) !== null);
wire('saveAudioCache', async (key, data) => {
    const buffer = Buffer.from(data);
    await fs.promises.writeFile(audioFileOf(key), buffer);
    return { path: audioFileOf(key), size: buffer.length };
});
wire('removeAudioCache', async (key) => {
    await fs.promises.rm(audioFileOf(key), { force: true });
    return true;
});
wire('clearAudioCache', async () => {
    await fs.promises.rm(files.audio, { recursive: true, force: true });
    fs.mkdirSync(files.audio, { recursive: true });
    return true;
});
wire('getAudioCacheUsage', () => dirSizeOf(files.audio).bytes);
wire('getAudioCacheStats', () => dirSizeOf(files.audio));
wire('setMediaCacheLimit', (bytes) => {
    const store = readJson(files.settings, {});
    store.mediaCacheLimit = bytes;
    writeJson(files.settings, store);
    return true;
});

// —— 封面缓存 ——
const coverFileOf = (key, mime) => {
    const ext = mime === 'image/png' ? '.png' : mime === 'image/webp' ? '.webp' : '.jpg';
    return path.join(files.covers, `${String(key).replace(/[^\w.-]/g, '_')}${ext}`);
};
wire('getCoverCache', (key) => {
    for (const ext of ['.jpg', '.png', '.webp']) {
        const file = path.join(files.covers, `${String(key).replace(/[^\w.-]/g, '_')}${ext}`);
        if (fs.existsSync(file)) return { path: file, size: fs.statSync(file).size };
    }
    return null;
});
wire('saveCoverCache', async (key, data, mimeType) => {
    const file = coverFileOf(key, mimeType);
    await fs.promises.writeFile(file, Buffer.from(data));
    return { path: file };
});
wire('removeCoverCache', async (key) => {
    for (const ext of ['.jpg', '.png', '.webp']) {
        await fs.promises.rm(path.join(files.covers, `${String(key).replace(/[^\w.-]/g, '_')}${ext}`), { force: true });
    }
    return true;
});
wire('getCoverCacheUsage', () => dirSizeOf(files.covers).bytes);
wire('clearCoverCache', async () => {
    await fs.promises.rm(files.covers, { recursive: true, force: true });
    fs.mkdirSync(files.covers, { recursive: true });
    return true;
});

// —— K 歌作品：复用主进程那份实现（它只依赖 app.getPath） ——
const fakeApp = { getPath: (name) => (name === 'userData' ? DATA : DATA) };
const karaokeTakes = require(path.join(REPO, 'electron/karaokeTakes.cjs'));
wire('listKaraokeTakes', () => karaokeTakes.listKaraokeTakes({ app: fakeApp }));
wire('deleteKaraokeTake', (id) => karaokeTakes.deleteKaraokeTake({ app: fakeApp, id }));
wire('readKaraokeTakeWav', (id) => karaokeTakes.readKaraokeTakeWav({ app: fakeApp, id }));

// —— 调试：状态 + 运行日志 ——
const debugState = new Map();
const runtimeLog = path.join(DATA, 'logs/runtime/main.log');
wire('debugGetState', () => Object.fromEntries(debugState));
wire('debugSetState', (next) => {
    for (const [key, value] of Object.entries(next ?? {})) debugState.set(key, value);
    return true;
});
wire('debugWriteRuntimeLines', async (lines) => {
    fs.mkdirSync(path.dirname(runtimeLog), { recursive: true });
    const text = (Array.isArray(lines) ? lines : [lines]).map((line) => `${line}\n`).join('');
    await fs.promises.appendFile(runtimeLog, text);
    return true;
});
wire('debugReportRendererMemory', () => true);
wire('debugGetRenderedFonts', () => []);

// —— 模型：桌面上是随包资源，这里先按"没有"回答 ——
wire('getAutomixModelsPresent', () => ({ beat_this: false, htdemucs: false, htdemucs_gpu: false }));
wire('getGpuPreferenceState', () => null);
// 形状是 { dir, count, bytes } | null：给别的形状会让提示框算出 NaN MB 并挡在第一屏。
wire('checkLegacyModels', () => null);
wire('resolveLegacyModels', () => ({ ok: true }));

// —— 下载：队列状态落盘；真正的字节流等 M2 接上取址通道 ——
wire('listSongDownloads', () => readJson(files.downloads, { jobs: [] }));
wire('readSongDownloadFile', () => null);
wire('configureSongDownloads', (config) => {
    const state = readJson(files.downloads, { jobs: [] });
    state.config = config;
    writeJson(files.downloads, state);
    return true;
});
for (const [methodPath, nextState] of [['pauseSongDownload', 'paused'], ['resumeSongDownload', 'queued'], ['cancelSongDownload', 'canceled']]) {
    wire(methodPath, (id) => {
        const job = downloadJobs.get(id);
        if (job) {
            job.controller.abort();
            if (nextState !== 'paused') downloadJobs.delete(id);
        }
        broadcast('song-download-progress', { id, state: nextState, received: 0, expected: 0, speed: 0, error: null, targetPath: '' });
        return true;
    });
}
// 真正的下载：渲染层给了 id / url / 落盘路径就自己拉，进度按 SSE 推回去。
// 取链（谁给 url）还是 M2 的事，这里只负责"有 url 就能下"。
const downloadJobs = new Map();

const emitJob = (job) => broadcast('song-download-progress', {
    id: job.id,
    state: job.state,
    targetPath: job.targetPath,
    received: job.received,
    expected: job.expected,
    speed: job.speed,
    error: job.error ?? null,
});

wire('startSongDownload', async (id, url, targetPath) => {
    if (!id || !url || !targetPath) {
        const error = new Error('startSongDownload 需要 id / url / targetPath');
        error.code = 'bad-args';
        throw error;
    }
    const controller = new AbortController();
    const job = { id, url, targetPath, state: 'downloading', received: 0, expected: 0, speed: 0, error: null, controller };
    downloadJobs.set(id, job);
    emitJob(job);

    const part = `${targetPath}.part`;
    fs.mkdirSync(path.dirname(targetPath), { recursive: true });
    void (async () => {
        const startedAt = Date.now();
        try {
            const response = await fetch(url, { signal: controller.signal });
            if (!response.ok || !response.body) throw new Error(`HTTP ${response.status}`);
            job.expected = Number(response.headers.get('content-length') ?? 0);
            const out = fs.createWriteStream(part);
            let lastEmit = 0;
            for await (const chunk of response.body) {
                out.write(chunk);
                job.received += chunk.length;
                const now = Date.now();
                if (now - lastEmit >= 500) {
                    lastEmit = now;
                    job.speed = job.received / Math.max(0.001, (now - startedAt) / 1000);
                    emitJob(job);
                }
            }
            await new Promise((resolve, reject) => out.end((error) => (error ? reject(error) : resolve())));
            await fs.promises.rename(part, targetPath);
            job.state = 'done';
            job.speed = 0;
        } catch (error) {
            job.state = error?.name === 'AbortError' ? 'canceled' : 'error';
            job.error = job.state === 'error' ? String(error?.message ?? error) : null;
            await fs.promises.rm(part, { force: true });
        }
        downloadJobs.delete(id);
        emitJob(job);
    })();
    return { id, targetPath };
});

// —— 「这个宿主没有，但调用要有合理答案」的一组 ——
// 桌面专属的窗口/快捷键/桌面音源/HiFi/Stage/OBS：手机上不存在，但调用点很多，
// 返回一个明确的"没有"比抛错更接近真实情况，也不会把界面搞成一片未捕获异常。
const SOFT_DEFAULTS = {
    getPageZoomFactor: 1,
    setPageZoomFactor: true,
    isWindowFullscreen: false,
    isWindowMaximized: false,
    getBackgroundThrottlingState: { active: false },
    getGlobalShortcutBackend: null,
    getLyricApiStatus: { enabled: false },
    getObsBrowserSourceStatus: { enabled: false },
    getStageStatus: { enabled: false },
    getPlaybackSyncBridgeStatus: { enabled: false },
    consumeWindowPlaybackHandoff: null,
    pushRuntimeSnapshot: true,
    setAppLocale: true,
    setAutomixEnabled: true,
    setNativeTheme: true,
    setMainWindowClickThroughUnlockHover: true,
    updateTaskbarControls: true,
    setPlaybackDisplaySleepBlockingActive: true,
};
for (const [methodPath, value] of Object.entries(SOFT_DEFAULTS)) {
    // mods.pushRuntimeSnapshot 在组里，路径要带前缀。
    const fullPath = methodPath === 'pushRuntimeSnapshot' ? 'mods.pushRuntimeSnapshot' : methodPath;
    if (!knownPaths.has(fullPath)) continue;
    wire(fullPath, () => value);
}
// HiFi 在手机上不存在（没有 mpv 子进程）。形状要照 src/types/hifi.ts 给全，
// 只给一个 { available: false } 会让读取 runtime.download.installing 的地方直接抛。
const HIFI_ABSENT = {
    available: false,
    path: null,
    version: null,
    source: null,
    errorCode: 'MPV_NOT_FOUND',
    manualPathRejected: false,
    platform: process.platform,
    arch: process.arch,
    download: { supported: false, version: null, installedVersion: null, updateAvailable: false, installing: false },
};
for (const [methodPath, value] of Object.entries({
    'hifi.configure': HIFI_ABSENT,
    'hifi.getRuntimeStatus': HIFI_ABSENT,
    'hifi.getSnapshot': HIFI_ABSENT,
})) {
    if (knownPaths.has(methodPath)) wire(methodPath, () => value);
}

// —— 事件推送（SSE）——
// preload 里 52 个 onXxx 都是 ipcRenderer.on(通道)。手机上换成一条 SSE 长连接，
// 事件名就是通道名，载荷原样是那个回调的第二个参数。
const sseClients = new Set();

const broadcast = (channel, payload) => {
    if (sseClients.size === 0) return;
    const frame = `event: ${channel}\ndata: ${JSON.stringify(payload ?? null)}\n\n`;
    for (const client of sseClients) {
        try {
            client.write(frame);
        } catch {
            sseClients.delete(client);
        }
    }
};

// 宿主自己的日志也转给渲染层的"运行日志"面板（桌面是 debug-main-lines 通道）。
const forward = (level) => {
    const original = console[level].bind(console);
    console[level] = (...parts) => {
        original(...parts);
        const text = parts.map((part) => (typeof part === 'string' ? part : String(part))).join(' ');
        broadcast('debug-main-lines', { level, text, at: Date.now() });
    };
};
for (const level of ['log', 'info', 'warn', 'error']) forward(level);

// 桌面专属的状态通道：手机上"没有"，但订阅方在等一条消息来收尾，所以连上时各发一条。
const ABSENT_STATUS_EVENTS = {
    'background-throttling-changed': { active: false },
    'update-status-changed': { status: 'disabled' },
    'lyric-api-status-changed': { enabled: false },
    'obs-browser-source-status-changed': { enabled: false },
    'discord-presence-status-changed': { enabled: false },
    'playback-sync-bridge-status-changed': { enabled: false },
};

// —— 音源模组：三点接入 ——
// 1) 加载主入口；2) invokeModRpc 把渲染层的 folium.rpc.call 转给对应音源的处理函数；
// 3) getSourceStates 报"谁是启用的"，界面据此显示音源列表。
const sourceModules = new Map();
for (const modId of MOBILE_SOURCE_MODS) {
    try {
        sourceModules.set(modId, loadSource({
            modId,
            dataDir: DATA,
            send: (channel, payload) => broadcast(channel, payload),
            log: (line) => console.log(line),
        }));
    } catch (error) {
        console.warn(`[sources] ${modId} 加载失败：${String(error?.message ?? error)}`);
    }
}

const sourceIdOf = (modId) => {
    const entry = sourceModules.get(modId);
    return entry ? entry.sourceIds[0] : modId;
};

wire('mods.invokeModRpc', async (modId, name, callArgs) => {
    const entry = sourceModules.get(modId);
    if (!entry) return { ok: false, error: `no-such-mod:${modId}` };
    // 只记方法名与参数个数：参数里有搜索词和 cookie，不写进日志。
    console.log(`[sources] ${modId}.${name}(${Array.isArray(callArgs) ? callArgs.length : '?'})`);
    try {
        return { ok: true, result: await entry.call(name, callArgs) };
    } catch (error) {
        return { ok: false, error: String(error?.message ?? error) };
    }
});

wire('mods.getSourceStates', () => {
    const rows = [];
    const states = {};
    for (const [modId, entry] of sourceModules) {
        for (const sourceId of entry.sourceIds) {
            states[sourceId] = 'enabled';
            rows.push({
                sourceId,
                modId,
                tier: 'host',
                state: 'enabled',
                name: null,
                keepForMatching: false,
                takeover: false,
                loaded: true,
                mainState: 'ready',
            });
        }
    }
    return { states, sources: rows };
});

wire('mods.reportSourcesRegistered', () => true);
wire('mods.reportModsStartAlive', () => true);
wire('mods.reportModsStartSettled', () => true);
wire('mods.getModCallStats', () => ({}));
const modDigestOf = (modId) => {
    const file = path.join(REPO, 'dist-mods', modId, 'client.mjs');
    try {
        return crypto.createHash('sha1').update(fs.readFileSync(file)).digest('hex').slice(0, 12);
    } catch {
        return '0';
    }
};

wire('mods.listMods', () => {
    const mods = [];
    for (const [modId, entry] of sourceModules) {
        const manifest = readJson(path.join(REPO, 'dist-mods', modId, 'mod.json'), {}) ?? {};
        const digest = modDigestOf(modId);
        mods.push({
            id: modId,
            name: manifest.name ?? modId,
            version: manifest.version ?? null,
            author: manifest.author ?? null,
            description: manifest.description ?? null,
            permissions: Array.isArray(manifest.permissions) ? manifest.permissions : [],
            status: 'loaded',
            error: null,
            enabled: true,
            trustStale: false,
            signature: { state: 'official', signer: null, keyId: null, verifiedAt: null },
            devSource: false,
            experimental: [],
            embedOrigins: [],
            folia: '>=2.0.0',
            hasMain: true,
            // 桌面上是 folia-mod://<id>/client.mjs；手机端指到本机服务，digest 进 query 让改过的模块重新 import。
            clientUrl: `http://127.0.0.1:${PORT}/mods/${modId}/client.mjs?d=${digest}`,
            loadOrder: mods.length,
            warnings: [],
            folium: 2,
            tier: 'host',
            kind: 'source',
            contexts: null,
            // 语言表目录：不传就等于"这个模组没有语言表"，界面上会露出 name.short、login.note 这种原始键。
            locales: manifest.locales ?? 'locales',
            // 渲染层的 register 按 localId 找 id，必须是对象数组（给字符串会被判成"不是这个模组的音源"）。
            sources: entry.sourceIds.map((sourceId) => ({
                id: sourceId,
                localId: sourceId,
                name: manifest.sources?.find((source) => source.id === sourceId)?.name ?? sourceId,
                state: 'enabled',
                keepForMatching: false,
                takeover: false,
                requires: [],
            })),
            sourcesOff: false,
            mainState: 'ready',
        });
    }
    return {
        mods,
        ffmpeg: { available: false, path: null, version: null, candidates: [] },
        directories: [],
        startSkipped: false,
    };
});

// —— 覆盖率 ——
const hostApi = hostApiInitial;
// 全部方法（含两个不走 IPC 的 local），覆盖率才有意义。
const rpcEntries = hostApi.entries.filter((entry) => entry.kind !== 'group');
const wired = rpcEntries.filter((entry) => handlers.has(entry.path));
const pending = rpcEntries.filter((entry) => !handlers.has(entry.path));

if (LIST_ONLY) {
    console.log(`实现了 ${wired.length}/${rpcEntries.length} 个方法\n`);
    console.log('已实现：');
    for (const entry of wired) console.log(`  ✓ ${entry.path.padEnd(34)} ${entry.channel}`);
    console.log('\n待实现（现在返回 unsupported）：');
    for (const entry of pending) console.log(`  · ${entry.path.padEnd(34)} ${entry.channel}`);
    process.exit(0);
}

// —— 服务 ——
ensureDirs();

const reply = (response, status, payload) => {
    const body = JSON.stringify(payload);
    response.writeHead(status, {
        'content-type': 'application/json; charset=utf-8',
        'content-length': Buffer.byteLength(body),
        'access-control-allow-origin': '*',
        'access-control-allow-headers': 'content-type, x-zilq-token',
        'access-control-allow-methods': 'POST, GET, OPTIONS',
        'cache-control': 'no-store',
    });
    response.end(body);
};

const server = http.createServer((request, response) => {
    if (request.method === 'OPTIONS') return reply(response, 204, {});
    if (request.method === 'GET' && request.url.startsWith('/mods/')) {
        // 音源 client 模块与语言表：桌面上走 folia-mod://，手机端用本机 HTTP（跨源 import 要 CORS）。
        const [modId, ...rest] = request.url.slice('/mods/'.length).split('?')[0].split('/');
        const relative = rest.join('/');
        if (!/^[\w-]+$/.test(modId ?? '') || relative.includes('..')) {
            return reply(response, 400, { ok: false, error: { message: 'bad mod path' } });
        }
        const file = path.join(REPO, 'dist-mods', modId, relative);
        let body;
        try {
            body = fs.readFileSync(file);
        } catch {
            return reply(response, 404, { ok: false, error: { message: `no such mod file: ${modId}/${relative}` } });
        }
        const type = relative.endsWith('.json') ? 'application/json; charset=utf-8'
            : relative.endsWith('.mjs') || relative.endsWith('.js') ? 'text/javascript; charset=utf-8'
                : 'application/octet-stream';
        response.writeHead(200, {
            'content-type': type,
            'content-length': body.length,
            'access-control-allow-origin': '*',
            'cache-control': 'no-store',
        });
        response.end(body);
        return undefined;
    }
    if (request.method === 'GET' && request.url === '/events') {
        response.writeHead(200, {
            'content-type': 'text/event-stream; charset=utf-8',
            'cache-control': 'no-store',
            connection: 'keep-alive',
            'access-control-allow-origin': '*',
        });
        response.write(': connected\n\n');
        sseClients.add(response);
        // 连上就先发一轮"这个宿主没有"的状态，订阅方不必等下一次变化。
        for (const [channel, payload] of Object.entries(ABSENT_STATUS_EVENTS)) {
            response.write(`event: ${channel}\ndata: ${JSON.stringify(payload)}\n\n`);
        }
        const heartbeat = setInterval(() => {
            try {
                response.write(': ping\n\n');
            } catch {
                clearInterval(heartbeat);
            }
        }, 15000);
        request.on('close', () => {
            clearInterval(heartbeat);
            sseClients.delete(response);
        });
        return undefined;
    }
    if (request.method === 'GET' && request.url === '/health') {
        return reply(response, 200, {
            ok: true,
            wired: wired.length,
            total: rpcEntries.length,
            data: DATA,
            pending: pending.map((entry) => entry.path),
        });
    }
    if (request.method !== 'POST' || request.url !== '/rpc') return reply(response, 404, { ok: false });

    let raw = '';
    request.on('data', (chunk) => {
        raw += chunk;
        if (raw.length > 64 * 1024 * 1024) request.destroy();
    });
    request.on('end', async () => {
        let payload;
        try {
            payload = JSON.parse(raw);
        } catch {
            return reply(response, 400, { ok: false, error: { message: 'bad json' } });
        }
        const { method, args: callArgs = [] } = payload ?? {};
        const entry = hostApi.entries.find((item) => item.path === method);
        if (!entry) return reply(response, 404, { ok: false, error: { message: `no such method: ${method}`, code: 'no-method' } });
        const handler = handlers.get(entry.path);
        if (!handler) {
            return reply(response, 501, { ok: false, error: { message: `${method} 还没在手机端实现`, code: 'unsupported' } });
        }
        try {
            const value = await handler(...(Array.isArray(callArgs) ? callArgs : [callArgs]));
            return reply(response, 200, { ok: true, value: value ?? null });
        } catch (error) {
            return reply(response, 500, { ok: false, error: { message: String(error?.message ?? error), code: error?.code ?? 'handler-failed' } });
        }
    });
});

server.listen(PORT, '127.0.0.1', () => {
    console.log(`[host] 监听 127.0.0.1:${PORT}，数据目录 ${DATA}`);
    console.log(`[host] rpc 覆盖：${wired.length}/${rpcEntries.length}（未实现的返回 unsupported，见 --list）`);
});
