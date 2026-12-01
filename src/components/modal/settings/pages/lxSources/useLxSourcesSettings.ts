import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

// src/components/modal/settings/pages/lxSources/useLxSourcesSettings.ts
// 「设置 → 洛雪自定义音源管理」这一页的状态与动作。全部经 folia-mods:rpc 打进洛雪模组 main 入口，
// 渲染层不碰脚本原文、不碰平台接口。这里的 invokeModRpc 返回两层包装：外层是宿主 IPC 的 { ok, result }，
// 里层是模组 RPC 的 { ok, data } / { ok:false, code, message }；失败都翻成一句能给读屏念的话。

export type LxScriptState = 'enabled' | 'matching' | 'disabled';

export interface LxScriptSupport {
    actions: string[];
    qualities: string[];
}

export interface LxScript {
    id: string;
    name: string;
    version: string;
    author: string;
    fileName: string;
    importedAt: number;
    state: LxScriptState;
    platforms: string[];
    sources: Record<string, LxScriptSupport>;
}

export interface LxBundle {
    id: string;
    label: string;
    url: string;
}

export interface LxBundleSummary {
    found: number;
    imported: number;
    updated: number;
    skipped: number;
    failed: Array<{ url: string; reason: string }>;
    report: LxProbeReport | null;
}

export interface LxState {
    scripts: LxScript[];
    activeId: string | null;
    platform: string | null;
    platforms: string[];
    searchAll: boolean;
    /** 最近一次出地址的脚本与档位；音质页显示「洛雪音源：脚本名」用。 */
    lastAudio: {
        scriptId: string;
        scriptName: string;
        platform: string;
        quality: string;
    } | null;
}

interface LxProbe {
    ok: boolean;
    note: string;
    /** 探测中：这一格还没出结果，界面画成「检测中」。 */
    pending?: boolean;
    /** 实测取链总耗时；超时/失败为 null。 */
    ms?: number | null;
    timeout?: boolean;
    /** 是否进入这个平台的优选脚本池。 */
    pool?: boolean;
}

export interface LxProbeReport {
    keyword: string;
    probedAt: number;
    /** 各脚本×平台的取链探测是否已全部回填；false 时界面继续轮询。 */
    done: boolean;
    /** 脚本 id → 平台键 → 取链延迟。 */
    scripts: Array<{
        id: string;
        name: string;
        state: LxScriptState;
        platforms: Record<string, {
            byId: LxProbe;
            ms: number | null;
            timeout: boolean;
            pool: boolean;
            qualities: string[];
        }>;
    }>;
}

type RpcEnvelope<T> = { ok: true; result: { ok: true; data: T } } | { ok: true; result: { ok: false; code: string; message: string } } | { ok: false; error?: string };

const call = async <T,>(name: string, ...args: unknown[]): Promise<T> => {
    if (!window.electron?.mods) throw new Error('not available outside the desktop app');
    const envelope = await window.electron.mods.invokeModRpc('lxmusic', name, args) as RpcEnvelope<T>;
    if (!envelope.ok) throw new Error(envelope.error ?? 'rpc failed');
    const inner = envelope.result;
    if (!inner.ok) throw new Error(inner.message || inner.code);
    return inner.data;
};

/** 导入失败的 `import:<原因>` → 一句本地话；其它失败回原文。 */
const importError = (t: (key: string, options?: Record<string, unknown>) => string, error: unknown): string => {
    const raw = error instanceof Error ? error.message : String(error);
    const reason = raw.startsWith('import:') ? raw.slice('import:'.length) : raw;
    const known = [
        'too-large', 'not-a-script', 'no-platform', 'too-many', 'load-failed', 'unreadable', 'invalid-url', 'download-failed',
    ];
    return known.includes(reason) ? t(`lxSourcesSettings.errors.${reason}`) : raw;
};

export const useLxSourcesSettings = () => {
    const { t } = useTranslation();
    const [state, setState] = useState<LxState | null>(null);
    const [loading, setLoading] = useState(true);
    const [busy, setBusy] = useState<string | null>(null);
    const [message, setMessage] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
    const [probe, setProbe] = useState<LxProbeReport | null>(null);
    const [bundles, setBundles] = useState<LxBundle[]>([]);
    const mounted = useRef(true);

    useEffect(() => {
        mounted.current = true;
        call<LxState>('state').then(
            value => { if (mounted.current) { setState(value); setLoading(false); } },
            (error: unknown) => {
                if (!mounted.current) return;
                setMessage({ kind: 'error', text: importError(t, error) });
                setLoading(false);
            },
        );
        call<LxBundle[]>('scriptBundles').then(
            value => { if (mounted.current) setBundles(value); },
            () => undefined,
        );
        return () => { mounted.current = false; };
    }, [t]);

    const run = useCallback(async (key: string, action: () => Promise<void>) => {
        setBusy(key);
        setMessage(null);
        try {
            await action();
        } catch (error) {
            if (mounted.current) setMessage({ kind: 'error', text: importError(t, error) });
        } finally {
            if (mounted.current) setBusy(null);
        }
    }, [t]);

    const refresh = useCallback(async () => setState(await call<LxState>('state')), []);

    const setScriptState = useCallback((id: string, next: LxScriptState) => (
        run(`state:${id}`, async () => {
            setState(await call<LxState>('setScriptState', id, next));
            // 三态变了，之前那次探测结果不再对应当前状态，撤掉。
            setProbe(null);
        })
    ), [run]);

    const removeScript = useCallback((id: string, name: string) => (
        run(`remove:${id}`, async () => {
            setState(await call<LxState>('removeScript', id));
            setProbe(null);
            setMessage({ kind: 'ok', text: t('lxSourcesSettings.removed', { name }) });
        })
    ), [run, t]);

    const importFromUrl = useCallback((address: string, mirror: boolean) => (
        run('import-url', async () => {
            setState(await call<LxState>('importScriptFromUrl', address, mirror));
            setProbe(null);
            setMessage({ kind: 'ok', text: t('lxSourcesSettings.imported') });
        })
    ), [run, t]);

    const importFromBundle = useCallback((address: string, mirror: boolean) => (
        run('bundle', async () => {
            const result = await call<LxBundleSummary>('importScriptBundle', address, mirror);
            setState(await call<LxState>('state'));
            if (result.report) setProbe(result.report);
            setMessage({
                kind: result.failed.length > 0 ? 'error' : 'ok',
                text: t('lxSourcesSettings.bundleDone', {
                    found: result.found, added: result.imported, updated: result.updated, failed: result.failed.length,
                }),
            });
        })
    ), [run, t]);

    const importFromFile = useCallback(() => (
        run('import-file', async () => {
            const next = await call<LxState | null>('importScript');
            if (next) setState(next);
            setProbe(null);
            setMessage({ kind: 'ok', text: t('lxSourcesSettings.imported') });
        })
    ), [run, t]);

    const selectScript = useCallback((id: string) => (
        run(`select:${id}`, async () => { setState(await call<LxState>('selectScript', id)); })
    ), [run]);

    const setPlatform = useCallback((platform: string) => (
        run(`platform:${platform}`, async () => { setState(await call<LxState>('setPlatform', platform)); })
    ), [run]);

    const probeAll = useCallback(() => (
        run('probe', async () => {
            // 样歌固定为《如果 极光类型》，不需要在界面上输入关键词。
            const started = await call<{ id: string; report: LxProbeReport }>('probeStart');
            if (!mounted.current) return;
            setProbe(started.report);
            const deadline = Date.now() + 30_000;
            for (;;) {
                if (!mounted.current) return;
                if (Date.now() > deadline) throw new Error('probe timed out');
                await new Promise(resolve => window.setTimeout(resolve, 250));
                const next = await call<LxProbeReport | null>('probeStatus', started.id);
                if (!mounted.current) return;
                if (!next) throw new Error('probe session expired');
                setProbe(next);
                if (next.done) return;
            }
        })
    ), [run]);

    return {
        state, loading, busy, message, probe,
        refresh, setScriptState, removeScript, importFromUrl, importFromFile, importFromBundle, bundles,
        selectScript, setPlatform, probeAll, clearMessage: () => setMessage(null),
    };
};
