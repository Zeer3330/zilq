import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SongResult } from '../../../src/types';

// test/unit/karaoke/karaokeFeedService.test.ts
// 推荐池读红心的降级：user_playlist 被平台拒绝时，用账户缓存里的「我喜欢」collection id
// 走 playlist_track_all，仍能把歌曲放进池里，而不是把整池标成失败。

const mocks = vi.hoisted(() => ({
    liked: vi.fn(),
    details: vi.fn(),
    tracks: vi.fn(),
    recent: vi.fn(),
    accounts: {} as Record<string, unknown>,
}));

vi.mock('@/services/onlineMusic/omni', () => ({
    omni: {
        getProviderLikedSongIds: mocks.liked,
        getSongDetails: mocks.details,
        getCollectionTracks: mocks.tracks,
    },
}));
vi.mock('@/stores/useOnlineProviderAccountStore', () => ({
    useOnlineProviderAccountStore: { getState: () => ({ accounts: mocks.accounts }) },
}));
vi.mock('@/library/core/home/explore/recentPlays', () => ({ recentPlaysOf: mocks.recent }));

import { loadKaraokePools } from '../../../src/library/core/karaoke/karaokeFeed.service';

const song = { id: 'liked-song', name: 'Counting Stars' } as unknown as SongResult;

describe('红心池降级', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mocks.accounts = {
            kugou: {
                status: 'authenticated',
                user: { id: '1' },
                collections: [{ providerId: 'kugou', id: 'liked-1', type: 'playlist', name: '我喜欢', isOwned: true }],
            },
            netease: { status: 'authenticated', user: { id: '2' }, collections: [] },
        };
        mocks.recent.mockReturnValue([]);
        mocks.liked.mockImplementation(async (providerId: string) => {
            if (providerId === 'kugou') throw new Error('KuGou request failed (operation=user_playlist status=502)');
            return { ids: [] };
        });
        mocks.tracks.mockResolvedValue({ items: [song] });
    });

    it('平台拒绝 user_playlist 时，用缓存歌单读回红心歌曲', async () => {
        const result = await loadKaraokePools();
        expect(mocks.tracks).toHaveBeenCalledWith(
            expect.objectContaining({ id: 'liked-1' }),
            { limit: 60, offset: 0 },
        );
        expect(result.statuses.find(status => status.key === 'kugou:liked')).toMatchObject({ state: 'ok', count: 1 });
        expect(result.pools['kugou:liked']).toEqual([song]);
        expect(mocks.details).not.toHaveBeenCalled();
    });

    it('没有缓存歌单时仍然把该池标成 error', async () => {
        (mocks.accounts.kugou as { collections: unknown[] }).collections = [];
        const result = await loadKaraokePools();
        expect(result.statuses.find(status => status.key === 'kugou:liked')).toMatchObject({ state: 'error', count: 0 });
        expect(mocks.tracks).not.toHaveBeenCalled();
    });
});
