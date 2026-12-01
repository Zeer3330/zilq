import { describe, expect, it } from 'vitest';
import type { FoliumSourceMainApi } from '@/mods/folium/mainContract';
import activate from '../../../sources/lxmusic/main/index';
import { SANDBOX_PARTITION } from '../../../sources/lxmusic/main/sandboxHost';
import type { LxScriptRecord } from '../../../sources/lxmusic/main/scripts';

// 渐进式探测：probeStart 立即回骨架（每格 pending），probeStatus 轮询拿回填后的快照，
// probeScripts 兼容旧语义、等到完整才回。沙箱是假的，不联网。

type Serve = (request: Request) => Response | Promise<Response>;
type Rpc = Map<string, (...args: unknown[]) => Promise<unknown>>;

const fakeApi = (records: LxScriptRecord[], codes: Record<string, string>) => {
    const rpc: Rpc = new Map();
    const storage = new Map<string, unknown>([
        ['scripts', records],
        ...Object.entries(codes).map(([id, code]) => [`script:${id}`, code] as const),
    ]);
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
                if (code.includes('__lxHost.call(')) return 'http://example.com/a.mp3';
                return { sources: { tx: {}, wy: {} } };
            },
            session: { on: () => undefined },
        },
    });
    const api = {
        log: { info: () => undefined, warn: () => undefined, error: () => undefined },
        storage: {
            get: async (key: string) => storage.get(key),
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
    return rpc;
};

type DeclaredSources = Record<string, { actions: string[]; qualitys: string[] }>;
const record = (id: string, sources: DeclaredSources): LxScriptRecord => ({
    id,
    info: { name: `script ${id}` },
    sources: sources as LxScriptRecord['sources'],
    importedAt: 1,
    fileName: `${id}.js`,
    state: 'enabled',
});
const KW = { actions: ['musicUrl' as const, 'search' as const, 'lyric' as const], qualitys: ['128k' as const] };

type Report = {
    keyword: string;
    probedAt: number;
    done: boolean;
    scripts: Array<{
        id: string;
        platforms: Record<string, { byId: { ok: boolean; note: string; pending?: boolean }; ms: number | null; timeout: boolean; pool: boolean; qualities: string[] }>;
    }>;
};

describe('progressive probing session', () => {
    it('probeStart returns a pending skeleton immediately, probeStatus converges to done', async () => {
        const rpc = fakeApi([record('s1', { tx: KW, wy: KW })], { s1: 'code s1' });
        const wrapped = await rpc.get('probeStart')!('晴天') as { ok: true; data: { id: string; report: Report } };
        expect(wrapped.ok).toBe(true);
        const started = wrapped.data;
        expect(started.id).toMatch(/^probe-\d+$/);
        // 骨架：脚本、平台齐全，但取链延迟都还没定稿。
        expect(started.report.scripts.map(s => s.id)).toEqual(['s1']);
        expect(Object.keys(started.report.scripts[0].platforms).sort()).toEqual(['tx', 'wy']);
        for (const slot of Object.values(started.report.scripts[0].platforms)) {
            expect(slot.byId.pending).toBe(true);
            expect(slot.ms).toBeNull();
            expect(slot.pool).toBe(false);
        }
        expect(started.report.done).toBe(false);

        // 轮询到定稿：每格都回填、pending 标记消失、done 为真。
        let final: Report | null = null;
        for (let i = 0; i < 40; i++) {
            final = ((await rpc.get('probeStatus')!(started.id)) as { ok: true; data: Report }).data;
            if (final.done) break;
            await new Promise(resolve => setTimeout(resolve, 10));
        }
        expect(final).not.toBeNull();
        expect(final!.done).toBe(true);
        for (const slot of Object.values(final!.scripts[0].platforms)) {
            expect(slot.byId.pending).toBeUndefined();
            expect(typeof slot.byId.ok).toBe('boolean');
            expect(typeof slot.timeout).toBe('boolean');
            expect(slot.ms === null || typeof slot.ms === 'number').toBe(true);
        }
    });

    it('probeStatus returns null for an unknown session', async () => {
        const rpc = fakeApi([record('s1', { tx: KW })], { s1: 'code s1' });
        expect(await rpc.get('probeStatus')!('probe-does-not-exist')).toMatchObject({ ok: true, data: null });
    });

    it('probeScripts keeps the one-shot semantics: full report, no pending cells', async () => {
        const rpc = fakeApi([record('s1', { tx: KW })], { s1: 'code s1' });
        const result = await rpc.get('probeScripts')!('晴天') as { ok: true; data: Report };
        expect(result.ok).toBe(true);
        expect(result.data.done).toBe(true);
        expect(result.data.scripts).toHaveLength(1);
        const slot = result.data.scripts[0].platforms.tx;
        expect(slot.byId.pending).toBeUndefined();
        expect(slot.ms === null || typeof slot.ms === 'number').toBe(true);
        // 假 fetch 回的不是音频，探链不通过；整轮定稿，不留下 pending。
        expect(slot.byId.ok).toBe(false);
    });
});
