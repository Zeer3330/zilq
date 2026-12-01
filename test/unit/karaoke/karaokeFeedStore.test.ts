// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SongResult } from '../../../src/types';
import type { KaraokePools } from '../../../src/library/core/karaoke/karaokeFeed';

const mockLoad = vi.hoisted(() => vi.fn());
vi.mock('@/library/core/karaoke/karaokeFeed.service', () => ({ loadKaraokePools: mockLoad }));

import { useKaraokeFeedStore } from '../../../src/library/core/karaoke/useKaraokeFeedStore';

const song = (providerId: string, index: number): SongResult => ({
    id: `${providerId}-${index}`,
    name: `song-${providerId}-${index}`,
    artists: [],
    album: { name: '', coverUrl: null },
    durationMs: 1000,
    sourceRef: { kind: 'online', providerId, mediaId: String(index) },
}) as unknown as SongResult;

const pools: KaraokePools = {
    'kugou:recent': Array.from({ length: 30 }, (_, i) => song('kugou', i)),
    'netease:recent': Array.from({ length: 30 }, (_, i) => song('netease', i)),
    'kugou:liked': Array.from({ length: 30 }, (_, i) => song('kugou', 100 + i)),
    'netease:liked': Array.from({ length: 30 }, (_, i) => song('netease', 100 + i)),
};

describe('推荐区预取', () => {
    beforeEach(() => {
        vi.useFakeTimers();
        mockLoad.mockResolvedValue({ pools, statuses: [], any: true });
        useKaraokeFeedStore.setState({
            pools: {}, statuses: [], songs: [], sources: [], used: [], pending: null, status: 'idle', loadingMore: false,
        });
    });

    afterEach(() => vi.useRealTimers());

    it('首批 40 首，下一批提前算好；下拉直接消费缓存', async () => {
        await useKaraokeFeedStore.getState().refresh();
        const first = useKaraokeFeedStore.getState().songs;
        expect(first).toHaveLength(40);
        expect(useKaraokeFeedStore.getState().sources).toHaveLength(40);
        expect(useKaraokeFeedStore.getState().sources[0]).toMatch(/^(kugou|netease):(recent|liked)$/);
        const { songs: labeled, sources: labels } = useKaraokeFeedStore.getState();
        labels.forEach((pool, index) => {
            const id = labeled[index].id;
            if (pool === 'kugou:liked') expect(id).toMatch(/^kugou-1\d\d$/);
            if (pool === 'netease:liked') expect(id).toMatch(/^netease-1\d\d$/);
            if (pool === 'kugou:recent') expect(id).toMatch(/^kugou-\d$/);
            if (pool === 'netease:recent') expect(id).toMatch(/^netease-\d$/);
        });
        expect(useKaraokeFeedStore.getState().pending?.plan.songs).toHaveLength(40);
        const loadedBefore = mockLoad.mock.calls.length;

        useKaraokeFeedStore.getState().loadMore();
        expect(useKaraokeFeedStore.getState().songs).toHaveLength(80);
        expect(useKaraokeFeedStore.getState().sources).toHaveLength(80);
        expect(mockLoad.mock.calls.length).toBe(loadedBefore);

        await vi.runAllTimersAsync();
        expect(useKaraokeFeedStore.getState().loadingMore).toBe(false);
        expect(useKaraokeFeedStore.getState().pending?.plan.songs).toHaveLength(40);
        expect(mockLoad.mock.calls.length).toBe(loadedBefore);
    });

    it('相邻批不重复', async () => {
        await useKaraokeFeedStore.getState().refresh();
        const first = useKaraokeFeedStore.getState().songs.map(item => item.id);
        useKaraokeFeedStore.getState().loadMore();
        const second = useKaraokeFeedStore.getState().songs.slice(40).map(item => item.id);
        expect(second.every(id => !first.includes(id))).toBe(true);
    });
});
