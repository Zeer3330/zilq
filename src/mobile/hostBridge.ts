// src/mobile/hostBridge.ts
// 手机壳里的 window.electron 垫片：把宿主接口转成到本机 node 服务的 RPC。
// 只在"确实有宿主"时才装：shell 通过 window.__zilqHost 注入地址，桌面调试时用 localStorage 打开。
// 没装的时候渲染层照旧走自己的 Web 降级路径，所以这个文件不改变任何现有行为。
// 方法名与通道的对应关系由 shared/hostApi.json 维护，这边不需要知道清单。

import hostApi from '../../shared/hostApi.json';

type RpcReply = { ok: true; value: unknown } | { ok: false; error?: { message?: string; code?: string } };

type HostConfig = { url: string; token?: string };

const ENABLE_KEY = 'zilq:enableHost';
/** 宿主真正拥有的路径（方法 + 分组）。不在表里的一律返回 undefined，免得让 `electron.platform` 这类读取拿到一个函数。 */
const KNOWN_PATHS = new Set(hostApi.entries.map((entry) => entry.path));
/** 事件方法路径 → IPC 通道名；SSE 用通道名当事件名。 */
const CHANNEL_OF_PATH = new Map(
    hostApi.entries
        .filter((entry) => entry.kind === 'events' && entry.channel)
        .map((entry) => [entry.path, entry.channel as string]),
);
const EVENT_WARNED = new Set<string>();

/** 宿主地址：壳注入的优先，其次是桌面调试开关，最后是约定的默认端口。 */
const hostConfigOf = (): HostConfig | null => {
    const injected = (window as unknown as { __zilqHost?: HostConfig }).__zilqHost;
    if (injected?.url) return injected;
    try {
        // 开发时用 ?host=1 打开，省得先跑一段 localStorage 脚本。
        if (import.meta.env.DEV && new URLSearchParams(location.search).has('host')) {
            return { url: new URLSearchParams(location.search).get('hostUrl') ?? 'http://127.0.0.1:8790' };
        }
        if (localStorage.getItem(ENABLE_KEY) === '1') {
            return { url: localStorage.getItem('zilq:hostUrl') ?? 'http://127.0.0.1:8790' };
        }
    } catch {
        // 隐私模式下 localStorage 会抛，当作没开。
    }
    return null;
};

const callRpc = async (config: HostConfig, method: string, args: unknown[]): Promise<unknown> => {
    const headers: Record<string, string> = { 'content-type': 'application/json' };
    if (config.token) headers['x-zilq-token'] = config.token;
    const response = await fetch(`${config.url}/rpc`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ method, args }),
    });
    const reply = (await response.json()) as RpcReply;
    if (!reply.ok) {
        const error = new Error(reply.error?.message ?? `host rpc failed: ${method}`);
        // 让调用方能区分"这个宿主没实现"和"实现了但失败"。
        (error as Error & { code?: string }).code = reply.error?.code ?? 'rpc-failed';
        throw error;
    }
    return reply.value;
};

// —— 事件：一条 SSE 长连接，事件名就是通道名 ——
let source: EventSource | null = null;
const listeners = new Map<string, Set<(payload: unknown) => void>>();

const ensureSource = (config: HostConfig): EventSource | null => {
    if (source) return source;
    if (typeof EventSource === 'undefined') return null;
    const url = new URL(`${config.url}/events`);
    if (config.token) url.searchParams.set('token', config.token);
    source = new EventSource(url.toString());
    source.onerror = () => {
        // EventSource 自己会重连；这里只记一条，免得刷屏。
        console.warn('[mobileHost] 事件通道断开，等待重连');
    };
    return source;
};

/** 订阅一个事件方法（如 onSongDownloadProgress）：按通道名挂到同一条 SSE 上。 */
const subscribe = (config: HostConfig, method: string, callback: (payload: unknown) => void) => {
    const channel = CHANNEL_OF_PATH.get(method);
    if (!channel) {
        if (!EVENT_WARNED.has(method)) {
            EVENT_WARNED.add(method);
            console.warn(`[mobileHost] 未知的事件方法：${method}`);
        }
        return () => {};
    }
    const events = ensureSource(config);
    if (!events) return () => {};
    let bucket = listeners.get(channel);
    if (!bucket) {
        bucket = new Set();
        listeners.set(channel, bucket);
        // 同一通道只挂一个 EventSource 监听，分发给所有订阅者。
        events.addEventListener(channel, (event) => {
            let payload: unknown = null;
            try {
                payload = JSON.parse((event as MessageEvent<string>).data);
            } catch {
                payload = (event as MessageEvent<string>).data;
            }
            for (const listener of bucket ?? []) listener(payload);
        });
    }
    const listener = (payload: unknown) => callback(payload);
    bucket.add(listener);
    return () => {
        bucket?.delete(listener);
        if (bucket && bucket.size === 0) listeners.delete(channel);
    };
};

/**
 * 用 Proxy 按路径现造调用：`electron.mods.listMods()` 会变成 rpc('mods.listMods')。
 * 这样不需要把 245 个方法名打进包，也不会因为 preload 改了而对不上。
 */
const nodeAt = (config: HostConfig, path: string[]): unknown => {
    const callable = (...args: unknown[]) => callRpc(config, path.join('.'), args);
    return new Proxy(callable, {
        get: (_target, property) => {
            if (typeof property !== 'string') return undefined;
            if (property === 'then') return undefined; // 免得被当成 thenable 展开
            // 函数自带的成员要透出去：调用方会写 `bridge.onXxx?.call(bridge, e)`，
            // 这里若按路径去查，`.call` 会拿到 undefined，报 "n.call is not a function"。
            if (property === 'call' || property === 'apply' || property === 'bind' || property === 'toString') {
                return Reflect.get(callable, property);
            }
            const next = [...path, property];
            // 表里没有的路径就是没有：`electron.platform` 之类的读取应该拿到 undefined（和 Web 版一致）。
            if (!KNOWN_PATHS.has(next.join('.'))) return undefined;
            return nodeAt(config, next);
        },
        apply: (_target, _thisArg, args) => {
            const name = path[path.length - 1] ?? '';
            if (/^on[A-Z]/.test(name)) {
                const handler = args[0];
                if (typeof handler !== 'function') return () => {};
                return subscribe(config, path.join('.'), handler as (payload: unknown) => void);
            }
            return callRpc(config, path.join('.'), args as unknown[]);
        },
        has: (_target, property) => typeof property === 'string'
            && KNOWN_PATHS.has([...path, property].join('.')),
    });
};

/** 探一次 /health，通不过就不装，渲染层继续走 Web 路径。 */
export const installMobileHostBridge = async (): Promise<boolean> => {
    if (typeof window === 'undefined') return false;
    if (window.electron) return false;
    const config = hostConfigOf();
    if (!config) return false;
    // 手机上 node 和页面是一起起来的：宿主可能要几秒才监听上，这里等一会儿再判定"没有宿主"。
    const deadline = Date.now() + 20000;
    let response: Response | null = null;
    while (Date.now() < deadline) {
        try {
            const attempt = await fetch(`${config.url}/health`, { signal: AbortSignal.timeout(1500) });
            if (attempt.ok) {
                response = attempt;
                break;
            }
        } catch {
            // 还没起来
        }
        await new Promise((resolve) => setTimeout(resolve, 500));
    }
    try {
        if (!response) return false;
        const health = (await response.json()) as { wired?: number; total?: number };
        (window as unknown as { electron: unknown }).electron = nodeAt(config, []);
        console.log(`[mobileHost] 已接上宿主 ${config.url}：${health.wired ?? '?'}/${health.total ?? '?'} 个 rpc 方法可用`);
        return true;
    } catch (error) {
        console.warn('[mobileHost] 宿主不可达，保持 Web 降级路径', error);
        return false;
    }
};
