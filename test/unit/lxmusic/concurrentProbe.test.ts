import { describe, expect, it } from 'vitest';
import type { FoliumSourceMainApi } from '@/mods/folium/mainContract';
import activate from '../../../sources/lxmusic/main/index';
import { SANDBOX_PARTITION } from '../../../sources/lxmusic/main/sandboxHost';
import type { LxScriptRecord } from '../../../sources/lxmusic/main/scripts';

// main 入口的并发探测：多个脚本、多个平台一次探测，结构正确且每个脚本原文只读一次。
// 沙箱是假的：脚本不真的跑，executeJavaScript 按 payload 回一个合法地址；公开搜索回空页，
// 所以没有样歌、不会触发后台补档（补档才会走真实 HTTP），这个测试全程不联网。

type Serve = (request: Request) => Response | Promise<Response>;

const fakeApi = (records: LxScriptRecord[], codes: Record<string, string>) => {
    const rpc = new Map<string, (...args: unknown[]) => Promise<unknown>>();
    const storage = new Map<string, unknown>([
        ['scripts', records],
        ...Object.entries(codes).map(([id, code]) => [`script:${id}`, code] as const),
    ]);
    const reads: string[] = [];
    const calls: string[] = [];
    const session = {
        partition: SANDBOX_PARTITION,
        intercept: (_scheme: string, _handler: Serve) => () => undefined,
        refusePermissions: () => () => undefined,
        setProxy: async () => undefined,
    };
    const hidden = () => ({
        isDestroyed: () => false,
        destroy: () => undefined,
        loadURL: async () => undefined,
        webContents: {
            setWindowOpenHandler: () => undefined,
            on: () => undefined,
            setWebRTCIPHandlingPolicy: () => undefined,
            setAudioMuted: () => undefined,
            executeJavaScript: async (code: string) => {
                if (code.includes('__lxHost.call(')) {
                    calls.push(code);
                    // 搜索/歌词/取地址都回一个格式合法的地址；没有样歌时 byId/lyric 不会被问。
                    return 'http://example.com/a.mp3';
                }
                return { sources: { tx: {}, wy: {}, kg: {} } };
            },
            session: { on: () => undefined },
        },
    });
    const api = {
        log: { info: () => undefined, warn: () => undefined, error: () => undefined },
        storage: {
            get: async (key: string) => {
                if (key.startsWith('script:')) reads.push(key);
                return storage.get(key);
            },
            set: async (key: string, value: unknown) => { storage.set(key, value); },
            delete: async (key: string) => { storage.delete(key); },
        },
        net: { session: () => session, fetch: async () => new Response('{}') },
        windows: { hidden, mainWindowPresent: () => true, onMainWindowChanged: () => () => undefined },
        dialog: { pickFile: async () => null },
        media: { serve: () => () => undefined, url: () => 'folia-mod://lxmusic/_media/stream' },
        rpc: { handle: (name: string, handler: (...args: unknown[]) => Promise<unknown>) => { rpc.set(name, handler); } },
        onBeforeUnload: () => () => undefined,
    };
    activate(api as unknown as FoliumSourceMainApi);
    return { rpc, reads, calls };
};

// storage 里存的是脚本声明的原始 sources（qualitys 拼写），library 读出来时才 sanitize 成 qualities。
type DeclaredSources = Record<string, { actions: string[]; qualitys: string[] }>;
const record = (id: string, sources: DeclaredSources): LxScriptRecord => ({
    id,
    info: { name: `script ${id}` },
    sources: sources as LxScriptRecord['sources'],
    importedAt: 1,
    fileName: `${id}.js`,
    state: 'enabled',
});
const KW = { actions: ['musicUrl' as const, 'search' as const, 'lyric' as const], qualitys: ['128k' as const, '320k' as const] };

describe('concurrent probing of many scripts', () => {
    it('reads each script source only once, however many platforms it declares', async () => {
        // s1 声明两家、s2 声明两家：串行实现会各读两次原文，并发实现各读一次。
        const { rpc, reads } = fakeApi(
            [record('s1', { tx: KW, wy: KW }), record('s2', { tx: KW, kg: KW })],
            { s1: 'code s1', s2: 'code s2' },
        );
        const result = await rpc.get('probeScripts')!('晴天') as { ok: true; data: { scripts: Array<{ id: string; platforms: Record<string, unknown> }> } };
        expect(result.ok).toBe(true);
        expect(reads.filter(key => key === 'script:s1')).toHaveLength(1);
        expect(reads.filter(key => key === 'script:s2')).toHaveLength(1);
        // 结果按脚本顺序稳定返回，每个脚本都拿到自己声明的全部平台。
        expect(result.data.scripts.map(script => script.id)).toEqual(['s1', 's2']);
        expect(Object.keys(result.data.scripts[0].platforms).sort()).toEqual(['tx', 'wy']);
        expect(Object.keys(result.data.scripts[1].platforms).sort()).toEqual(['kg', 'tx']);
    });

    it('reports each action and explains the ones it cannot probe, without failing the round', async () => {
        const { rpc } = fakeApi([record('s1', { tx: KW })], { s1: 'code s1' });
        const result = await rpc.get('probeScripts')!('晴天') as {
            ok: true; data: { scripts: Array<{ platforms: Record<string, { byId: { ok: boolean; note: string; pending?: boolean }; ms: number | null; timeout: boolean; pool: boolean; qualities: unknown }> }> };
        };
        const tx = result.data.scripts[0].platforms.tx;
        // 样歌是固定 id；假 fetch 回的不是音频，探链不通过，但整轮照常定稿并给出延迟字段。
        expect(tx.byId.ok).toBe(false);
        expect(tx.byId.pending).toBeUndefined();
        expect(tx.ms).toBeNull();
        expect(tx.timeout).toBe(false);
        expect(tx.qualities).toEqual(['128k', '320k']);
        expect(result.ok).toBe(true);
    });
});
