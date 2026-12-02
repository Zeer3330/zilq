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
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '../..');

const args = process.argv.slice(2);
const argOf = (name, fallback) => {
    const at = args.indexOf(name);
    return at >= 0 ? args[at + 1] : fallback;
};

const DATA = path.resolve(argOf('--data', path.join(REPO, '.zilq-mobile-data')));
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
wire('checkLegacyModels', () => ({ missing: [], present: [] }));
wire('resolveLegacyModels', () => true);

// —— 下载：队列状态落盘；真正的字节流等 M2 接上取址通道 ——
wire('listSongDownloads', () => readJson(files.downloads, { jobs: [] }));
wire('readSongDownloadFile', () => null);
wire('configureSongDownloads', (config) => {
    const state = readJson(files.downloads, { jobs: [] });
    state.config = config;
    writeJson(files.downloads, state);
    return true;
});
for (const [methodPath, nextStatus] of [['pauseSongDownload', 'paused'], ['resumeSongDownload', 'queued'], ['cancelSongDownload', 'cancelled']]) {
    wire(methodPath, (id) => {
        const state = readJson(files.downloads, { jobs: [] });
        state.jobs = (state.jobs ?? []).map((job) => (job.id === id ? { ...job, status: nextStatus } : job));
        writeJson(files.downloads, state);
        return true;
    });
}
wire('startSongDownload', () => {
    const error = new Error('手机端的下载还没接上取址通道（M2）');
    error.code = 'unsupported';
    throw error;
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
