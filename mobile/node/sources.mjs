// mobile/node/sources.mjs
// 在手机宿主里加载三家内置音源的主入口（dist-mods/<id>/index.cjs），并把 preload 那套
// FoliumSourceMainApi 里它们真正用到的那部分实现出来：rpc、diagnostics、seal、net.fetch、
// media.allow、legacy.store、paths.legacy、onBeforeUnload/onBeforeQuit。
//
// 和桌面不同的地方写在每个成员的注释里；没实现的成员不提供（音源访问时会直接抛，早暴露比静默降级好）。
import { createRequire } from 'node:module';
import { prepareAsarDeps } from './asarDeps.mjs';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '../..');

const { BUILTIN_SOURCE_TABLE } = require(path.join(REPO, 'electron/modSystem/builtinSources.cjs'));

/** 手机端先只跑这三家（波点/汽水/Spotify 等要桌面专属组件）。 */
export const MOBILE_SOURCE_MODS = Object.freeze(['netease', 'kugou', 'qq']);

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

/**
 * 密封存储。桌面上是 Electron safeStorage（OS 钥匙串）；手机端先用同目录下的密钥文件做 AES-256-GCM，
 * 等接上 Android Keystore 再换实现——形状不变，音源不需要改。
 */
const createSeal = (dataDir) => {
    const keyFile = path.join(dataDir, 'secrets.key');
    const keyOf = () => {
        try {
            return fs.readFileSync(keyFile);
        } catch {
            const key = crypto.randomBytes(32);
            fs.mkdirSync(path.dirname(keyFile), { recursive: true });
            fs.writeFileSync(keyFile, key, { mode: 0o600 });
            return key;
        }
    };
    return {
        isEncryptionAvailable: () => true,
        encryptString: (text) => {
            try {
                const iv = crypto.randomBytes(12);
                const cipher = crypto.createCipheriv('aes-256-gcm', keyOf(), iv);
                const body = Buffer.concat([cipher.update(String(text), 'utf8'), cipher.final()]);
                return Buffer.concat([iv, cipher.getAuthTag(), body]);
            } catch (error) {
                console.warn('[mobileSources] seal.encryptString 失败', error);
                throw error;
            }
        },
        decryptString: (buffer) => {
            try {
                if (!Buffer.isBuffer(buffer)) throw new TypeError('decryptString 需要一个 Buffer');
                const iv = buffer.subarray(0, 12);
                const tag = buffer.subarray(12, 28);
                const decipher = crypto.createDecipheriv('aes-256-gcm', keyOf(), iv);
                decipher.setAuthTag(tag);
                return Buffer.concat([decipher.update(buffer.subarray(28)), decipher.final()]).toString('utf8');
            } catch (error) {
                console.warn('[mobileSources] seal.decryptString 失败', error);
                throw error;
            }
        },
    };
};

/**
 * 加载一个音源模组。
 * @param {object} options
 * @param {string} options.modId  内置音源的模组 id（也是 dist-mods 下的目录名）
 * @param {string} options.dataDir 宿主数据目录
 * @param {(channel: string, payload: unknown) => void} options.send 往渲染层推事件
 * @param {(line: string) => void} options.log
 */
export const loadSource = ({ modId, dataDir, send, log }) => {
    const dir = path.join(REPO, 'dist-mods', modId);
    // 音源把第三方依赖压在 deps.<hash>.asar 里（桌面由 Electron 认），纯 node 要先解出来。
    prepareAsarDeps(path.join(REPO, 'dist-mods'), log, process.env.TMPDIR);
    const manifest = readJson(path.join(dir, 'mod.json'), null);
    if (!manifest) throw new Error(`没有找到 ${modId} 的构建产物（npm run sources:build）`);
    const row = BUILTIN_SOURCE_TABLE[modId] ?? {};
    const grantedKeys = new Set(row.storeKeys ?? []);
    const grantedDirs = new Set(row.userDataDirs ?? []);
    const seal = createSeal(dataDir);

    const handlers = new Map();
    const diagnostics = new Map();
    const disposers = [];
    const beforeQuit = new Set();

    const storeOf = (key) => path.join(dataDir, 'legacy', `${String(key).replace(/[^\w.-]/g, '_')}.json`);

    const api = {
        manifest,
        host: { folium: { major: 2, minor: 10 }, platform: 'android', locale: 'zh-CN' },
        rpc: {
            handle: (name, handler) => {
                if (typeof handler !== 'function') throw new TypeError('rpc.handle requires a function');
                if (handlers.has(name)) throw new Error(`rpc.handle: ${name} 已经注册过`);
                handlers.set(name, handler);
                return () => handlers.delete(name);
            },
            // 往渲染层推：走 SSE，事件名带上模组，和对端 onModRpcMessage 的分发约定一致。
            send: (name, payload) => send('folia-mods:rpc-message', { modId, name, payload: payload ?? null }),
        },
        reportError: (error, where) => log(`[sources:${modId}] ${where ?? 'error'} ${String(error?.stack ?? error)}`),
        diagnostics: {
            register: (sourceId, backend) => {
                diagnostics.set(sourceId, backend);
                return () => diagnostics.delete(sourceId);
            },
            snapshot: async (sourceId) => {
                const backend = diagnostics.get(sourceId);
                if (!backend) return null;
                return { sourceId, status: backend.getStatus?.() ?? null, diagnostics: backend.getDiagnostics?.() ?? null };
            },
            selfCheck: async (sourceId) => {
                const backend = diagnostics.get(sourceId);
                if (!backend) return null;
                return { sourceId, status: backend.getStatus?.() ?? null, hosts: backend.selfCheckHosts ?? [] };
            },
        },
        onBeforeUnload: (fn) => {
            disposers.push(fn);
            return () => disposers.splice(disposers.indexOf(fn), 1);
        },
        onBeforeQuit: (fn) => {
            beforeQuit.add(fn);
            return () => beforeQuit.delete(fn);
        },
        onDispose: (fn) => {
            disposers.push(fn);
            return () => disposers.splice(disposers.indexOf(fn), 1);
        },
        seal,
        // 音源要的 net.fetch 与浏览器的 fetch 同形；手机端直接给全局那个。
        net: { fetch: (url, options) => fetch(url, options) },
        // 桌面上这是 folia-mod:// 的媒体白名单；手机端媒体走本机 HTTP，登记一下就算了。
        media: { allow: () => () => {} },
        legacy: {
            store: {
                get: (key) => (grantedKeys.has(key) ? readJson(storeOf(key), undefined) : undefined) ?? undefined,
                set: (key, value) => {
                    if (!grantedKeys.has(key)) {
                        console.warn(`[mobileSources] legacy.store 键未获授权：${key}`);
                        throw new Error(`legacy-key-not-claimed:${key}`);
                    }
                    try {
                        writeJson(storeOf(key), value);
                    } catch (error) {
                        console.warn('[mobileSources] legacy.store.set 失败', key, error);
                        throw error;
                    }
                },
                has: (key) => fs.existsSync(storeOf(key)),
                delete: (key) => {
                    fs.rmSync(storeOf(key), { force: true });
                },
            },
        },
        paths: {
            legacy: (name) => {
                if (!grantedDirs.has(name)) throw new Error(`legacy-folder-not-claimed:${name}`);
                const dirPath = path.join(dataDir, 'legacy', name);
                fs.mkdirSync(dirPath, { recursive: true });
                return dirPath;
            },
        },
    };

    const entry = require(path.join(dir, 'index.cjs'));
    const activate = typeof entry === 'function' ? entry : entry.default ?? entry.activate;
    if (typeof activate !== 'function') throw new Error(`${modId} 的入口没有导出 activate`);

    const returned = activate(api);
    if (typeof returned === 'function') disposers.push(returned);
    log(`[sources:${modId}] 已加载，rpc 方法 ${handlers.size} 个：${[...handlers.keys()].join(', ')}`);

    return {
        modId,
        sourceIds: row.sources ?? [modId],
        call: async (name, args) => {
            const handler = handlers.get(name);
            if (!handler) throw new Error(`no-such-rpc:${modId}:${name}`);
            return handler(...(Array.isArray(args) ? args : []));
        },
        names: () => [...handlers.keys()],
        close: () => {
            for (const fn of beforeQuit) {
                try {
                    fn();
                } catch (error) {
                    log(`[sources:${modId}] beforeQuit 抛错 ${String(error?.message ?? error)}`);
                }
            }
            for (const fn of disposers.splice(0).reverse()) {
                try {
                    fn();
                } catch (error) {
                    log(`[sources:${modId}] dispose 抛错 ${String(error?.message ?? error)}`);
                }
            }
        },
    };
};
