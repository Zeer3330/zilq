import { describe, expect, it } from 'vitest';
import { CACHE_VERSION, deserializeCache, emptyCaches, serializeCache } from '../../../sources/lxmusic/main/cacheStore.ts';

// 音质能力表/载体缓存的落盘格式：过期、停用脚本、坏地址都要在恢复这一层挡住。

const now = 1_000_000;
const caps = () => new Map<string, Map<string, { qualities: Set<'128k' | '320k' | 'flac' | 'flac24bit'>; at: number }>>();
const carriers = () => new Map<string, Map<'128k' | '320k' | 'flac' | 'flac24bit', { url: string; scriptId: string; scriptName: string; at: number; verified: boolean }>>();

const opts = (overrides: Partial<Parameters<typeof deserializeCache>[1]> = {}): Parameters<typeof deserializeCache>[1] => ({
    now, capabilityTtlMs: 1000, carrierTtlMs: 500, isScriptEnabled: () => true, isCarrierUrlAllowed: () => true, maxSongs: 10, ...overrides,
});

describe('lxmusic cacheStore', () => {
    it('round-trips capabilities and carriers, dropping expired and disabled entries', () => {
        const capabilityMap = caps();
        capabilityMap.set('kg:abc', new Map([
            ['s1', { qualities: new Set(['128k', 'flac'] as const), at: now }],
            ['s2', { qualities: new Set(['320k'] as const), at: now - 2000 }],
        ]));
        const carrierMap = carriers();
        carrierMap.set('kg:abc', new Map([
            ['flac', { url: 'https://cdn.example/a.flac', scriptId: 's1', scriptName: '星澜', at: now, verified: true }],
            ['320k', { url: 'https://cdn.example/b.mp3', scriptId: 's2', scriptName: '旧脚本', at: now - 600, verified: true }],
        ]));
        const saved = serializeCache(capabilityMap, carrierMap, now, 1000, 500, new Set(['s1']), 10);
        expect(saved.version).toBe(CACHE_VERSION);
        expect(saved.capabilities).toHaveLength(1);
        expect(saved.carriers).toHaveLength(1);

        const restored = deserializeCache(saved, opts());
        expect([...restored.capabilities.get('kg:abc')!.keys()]).toEqual(['s1']);
        expect([...restored.capabilities.get('kg:abc')!.get('s1')!.qualities].sort()).toEqual(['128k', 'flac']);
        // 磁盘恢复的载体一律未验证，签发前要重探。
        expect(restored.carriers.get('kg:abc')!.get('flac')!.verified).toBe(false);
        expect(restored.carriers.get('kg:abc')!.has('320k')).toBe(false);
    });

    it('rejects bad versions, broken shapes, unknown qualities and blocked carrier urls', () => {
        expect(deserializeCache(null, opts()).capabilities.size).toBe(0);
        expect(deserializeCache({ version: CACHE_VERSION + 1, capabilities: [] }, opts()).capabilities.size).toBe(0);
        const raw = {
            version: CACHE_VERSION,
            capabilities: [
                { songKey: 'kg:abc', scriptId: 's1', qualities: ['128k', 'bogus'], at: now },
                { songKey: 'kg:def', scriptId: 's1', qualities: ['128k'], at: now - 5000 },
            ],
            carriers: [
                { songKey: 'kg:abc', quality: 'flac', url: 'http://127.0.0.1/x', scriptId: 's1', scriptName: 'x', at: now },
                { songKey: 'kg:def', quality: 'flac', url: 'https://cdn.example/ok.flac', scriptId: 's1', scriptName: 'x', at: now },
            ],
        };
        const restored = deserializeCache(raw, opts({ isCarrierUrlAllowed: url => url.startsWith('https://') }));
        expect([...restored.capabilities.get('kg:abc')!.get('s1')!.qualities]).toEqual(['128k']);
        expect(restored.capabilities.has('kg:def')).toBe(false);
        expect(restored.carriers.size).toBe(1);
        expect(restored.carriers.get('kg:def')!.get('flac')!.url).toBe('https://cdn.example/ok.flac');
    });

    it('honours disabled scripts and caps by song count', () => {
        const saved = {
            version: CACHE_VERSION,
            capabilities: ['a', 'b', 'c'].map(songKey => ({ songKey, scriptId: 's-off', qualities: ['128k' as const], at: now })),
            carriers: [],
        };
        const disabled = deserializeCache(saved, opts({ isScriptEnabled: () => false }));
        expect(disabled.capabilities.size).toBe(0);
        const capped = deserializeCache(saved, opts({ maxSongs: 2 }));
        expect(capped.capabilities.size).toBe(2);
        expect(emptyCaches().carriers.size).toBe(0);
    });
});
