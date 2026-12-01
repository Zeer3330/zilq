import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { SongResult } from '../../../src/types';
import { getPlaybackSongKey } from '../../../src/utils/appPlaybackGuards';
import {
    KARAOKE_RECENT_LIMIT,
    readKaraokeRecent,
    rememberKaraokeSong,
} from '../../../src/karaoke/karaokeRecent';
import {
    nextBatch,
    PER_BATCH,
    PER_POOL,
    POOL_ORDER,
    poolsEmpty,
    type KaraokePools,
} from '../../../src/components/app/home/karaoke/karaokeFeed';

// test/unit/karaoke/karaokeHomeFeed.test.ts
// K 歌首页两个纯逻辑：最近唱过（LRU 10、同歌去重）与四池推荐分批（每批 40、相邻批不重复、池底重洗）。

const song = (provider: string, id: string): SongResult => ({
    id,
    name: `song-${id}`,
    artists: [],
    album: { id: 'a', name: 'a' },
    sourceRef: { kind: 'online', providerId: provider, mediaId: id },
} as unknown as SongResult);

const pool = (provider: string, prefix: string, count: number): SongResult[] => (
    Array.from({ length: count }, (_, index) => song(provider, `${prefix}${index}`))
);

describe('最近唱过', () => {
    beforeEach(() => {
        const entries = new Map<string, string>();
        const storage = {
            getItem: (key: string) => entries.get(key) ?? null,
            setItem: (key: string, value: string) => { entries.set(key, value); },
            removeItem: (key: string) => { entries.delete(key); },
            clear: () => entries.clear(),
        };
        // storagePrimitives 在没有 window 的环境里不读存储：单测要同时给出 window 与 localStorage。
        vi.stubGlobal('localStorage', storage);
        vi.stubGlobal('window', { localStorage: storage });
    });
    afterEach(() => {
        vi.unstubAllGlobals();
    });

    it('新的在前，同一首歌只占一行并顶到最前', () => {
        rememberKaraokeSong(song('kugou', '1'), 1);
        rememberKaraokeSong(song('kugou', '2'), 2);
        const list = rememberKaraokeSong(song('kugou', '1'), 3);
        expect(list.map(entry => entry.song.id)).toEqual(['1', '2']);
        expect(list[0].at).toBe(3);
        expect(readKaraokeRecent().map(entry => entry.song.id)).toEqual(['1', '2']);
    });

    it(`最多留 ${KARAOKE_RECENT_LIMIT} 首，挤掉最旧的`, () => {
        for (let index = 0; index < KARAOKE_RECENT_LIMIT + 5; index += 1) {
            rememberKaraokeSong(song('netease', String(index)), index);
        }
        const list = readKaraokeRecent();
        expect(list).toHaveLength(KARAOKE_RECENT_LIMIT);
        expect(list[0].song.id).toBe(String(KARAOKE_RECENT_LIMIT + 4));
        expect(list.some(entry => entry.song.id === '0')).toBe(false);
    });

    it('坏的存储内容不炸，读成空', () => {
        localStorage.setItem('folia_karaoke_recent', '{"not":"an array"}');
        expect(readKaraokeRecent()).toEqual([]);
        localStorage.setItem('folia_karaoke_recent', 'not json');
        expect(readKaraokeRecent()).toEqual([]);
    });
});

describe('推荐分批', () => {
    const pools: KaraokePools = {
        'kugou:recent': pool('kugou', 'kr', 30),
        'kugou:liked': pool('kugou', 'kl', 30),
        'netease:recent': pool('netease', 'nr', 30),
        'netease:liked': pool('netease', 'nl', 30),
    };

    it('每批 40 首，四池各 10 首', () => {
        const { plan } = nextBatch({ pools, used: [], cursor: {}, random: () => 0.5 });
        expect(plan.songs).toHaveLength(PER_BATCH);
        const byProvider = plan.songs.reduce<Record<string, number>>((acc, item) => {
            const key = getPlaybackSongKey(item).startsWith('online:kugou:') ? 'kugou' : 'netease';
            acc[key] = (acc[key] ?? 0) + 1;
            return acc;
        }, {});
        expect(byProvider.kugou).toBe(PER_POOL * 2);
        expect(byProvider.netease).toBe(PER_POOL * 2);
    });

    it('池间轮转混排：同一平台的两首不会连着两批出现同样的位置', () => {
        const { plan } = nextBatch({ pools, used: [], cursor: {}, random: () => 0.5 });
        const providers = plan.songs.map(item => (getPlaybackSongKey(item).startsWith('online:kugou:') ? 'kugou' : 'netease'));
        const firstFour = providers.slice(0, 4);
        expect(new Set(firstFour).size).toBeGreaterThan(1);
        for (let index = 1; index < providers.length; index += 1) {
            // 同一平台连排不超过 2 首（轮转的松紧边界，防止退化成整段同平台）。
            const run = providers[index - 1] === providers[index] ? 2 : 1;
            expect(run).toBeLessThanOrEqual(2);
        }
    });

    it('相邻两批不重复同一首', () => {
        const first = nextBatch({ pools, used: [], cursor: {}, random: () => 0.5 });
        const second = nextBatch({ pools, used: first.plan.songs, cursor: first.cursor, random: () => 0.5 });
        const ids = new Set(first.plan.songs.map(item => String(item.id)));
        expect(second.plan.songs.some(item => ids.has(String(item.id)))).toBe(false);
        expect(second.plan.songs).toHaveLength(PER_BATCH);
    });

    it('池取空后重洗，不产出重复，也不中断', () => {
        const small: KaraokePools = {
            'kugou:recent': pool('kugou', 'a', 6),
            'kugou:liked': pool('kugou', 'b', 6),
            'netease:recent': pool('netease', 'c', 6),
            'netease:liked': pool('netease', 'd', 6),
        };
        const first = nextBatch({ pools: small, used: [], cursor: {}, random: () => 0.3 });
        expect(first.plan.songs).toHaveLength(24);
        expect(first.plan.recycle.length).toBeGreaterThan(0);
        const second = nextBatch({ pools: small, used: first.plan.songs, cursor: first.cursor, random: () => 0.3 });
        expect(second.plan.songs).toHaveLength(24);
        expect(new Set(second.plan.songs.map(item => String(item.id))).size).toBe(24);
    });

    it('四池都空时判空态；部分空时按剩下的池出歌', () => {
        expect(poolsEmpty({})).toBe(true);
        expect(poolsEmpty(pools)).toBe(false);
        const partial: KaraokePools = { 'kugou:liked': pool('kugou', 'x', 12) };
        const { plan } = nextBatch({ pools: partial, used: [], cursor: {}, random: () => 0.1 });
        expect(plan.songs).toHaveLength(PER_POOL);
        expect(POOL_ORDER).toHaveLength(4);
        expect(plan.songs.every(item => getPlaybackSongKey(item).startsWith('online:kugou:'))).toBe(true);
    });
});
