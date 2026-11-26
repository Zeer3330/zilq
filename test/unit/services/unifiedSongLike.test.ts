import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SongResult } from '@/types';

// test/unit/services/unifiedSongLike.test.ts
// 全应用一颗红心：显示只看 Folia「我喜欢的音乐」；按一下同时写平台账号和 Folia。

const omniMock = vi.hoisted(() => ({
    isSongLiked: vi.fn(() => false),
    canLikeSong: vi.fn(() => true),
    pressSongLike: vi.fn((_song: SongResult, liked: boolean) => ({ wanted: liked, joined: false, settled: Promise.resolve({ ok: true, liked }) })),
    sourceHasLikes: vi.fn(() => true),
    getProviderNaming: vi.fn(() => ({ displayName: 'p', shortName: 'p' })),
}));
const foliaMock = vi.hoisted(() => ({
    setFoliaSongFavorite: vi.fn(async () => null),
    toggleFoliaSongFavorite: vi.fn(async () => true),
}));
const storeMock = vi.hoisted(() => ({
    favoriteKeys: new Set<string>(),
    starred: new Set<string>(),
    setStarred: vi.fn(),
}));

vi.mock('@/services/onlineMusic/omni', () => ({ omni: omniMock }));
vi.mock('@/services/foliaPlaylist/foliaPlaylistService', () => foliaMock);
vi.mock('@/stores/useFoliaPlaylistsStore', () => ({
    useFoliaPlaylistsStore: { getState: () => ({ favoriteKeys: storeMock.favoriteKeys }) },
}));
vi.mock('@/stores/useLibraryStore', () => ({
    useLibraryStore: { getState: () => ({ starredNavidromeSongIds: storeMock.starred, setStarredNavidromeSongIds: storeMock.setStarred }) },
}));
vi.mock('@/services/navidromeService', () => ({
    getNavidromeConfig: vi.fn(() => null),
    navidromeApi: { star: vi.fn(), unstar: vi.fn() },
}));

import { isUnifiedSongLiked, pressUnifiedSongLike } from '@/services/songLike/unifiedSongLike';

const song = { id: 7, name: 'O', sourceRef: { kind: 'online', providerId: 'p', mediaId: '7' } } as unknown as SongResult;

describe('unified song like', () => {
    beforeEach(() => {
        storeMock.favoriteKeys.clear();
        omniMock.isSongLiked.mockReset().mockReturnValue(false);
        omniMock.canLikeSong.mockReset().mockReturnValue(true);
        omniMock.pressSongLike.mockReset().mockImplementation((_song: SongResult, liked: boolean) => ({
            wanted: liked, joined: false, settled: Promise.resolve({ ok: true, liked }),
        }));
        omniMock.sourceHasLikes.mockReset().mockReturnValue(true);
        omniMock.getProviderNaming.mockReset().mockReturnValue({ displayName: 'p', shortName: 'p' });
        foliaMock.setFoliaSongFavorite.mockClear();
        foliaMock.toggleFoliaSongFavorite.mockClear();
    });

    it('lights the heart only when Folia holds the song', () => {
        expect(isUnifiedSongLiked(song)).toBe(false);
        // 平台单方面收藏不算：只有 Folia 喜爱歌单里有才是已收藏。
        omniMock.isSongLiked.mockReturnValue(true);
        expect(isUnifiedSongLiked(song)).toBe(false);
        storeMock.favoriteKeys.add('online:p:7');
        expect(isUnifiedSongLiked(song)).toBe(true);
    });

    it('presses the platform heart and writes Folia in the same direction', () => {
        const press = pressUnifiedSongLike(song);
        expect(press.wanted).toBe(true);
        expect(omniMock.pressSongLike).toHaveBeenCalledWith(song, true);
        expect(foliaMock.setFoliaSongFavorite).toHaveBeenCalledWith(song, true);
        expect(foliaMock.toggleFoliaSongFavorite).not.toHaveBeenCalled();
    });

    it('removes from both sides when Folia already holds the song', () => {
        storeMock.favoriteKeys.add('online:p:7');
        omniMock.isSongLiked.mockReturnValue(true);
        const press = pressUnifiedSongLike(song);
        expect(press.wanted).toBe(false);
        expect(omniMock.pressSongLike).toHaveBeenCalledWith(song, false);
        expect(foliaMock.setFoliaSongFavorite).toHaveBeenCalledWith(song, false);
    });

    it('uses only Folia for a source without account likes', () => {
        omniMock.sourceHasLikes.mockReturnValue(false);
        const press = pressUnifiedSongLike(song);
        expect(press.wanted).toBe(true);
        expect(foliaMock.toggleFoliaSongFavorite).toHaveBeenCalledWith(song);
        expect(omniMock.pressSongLike).not.toHaveBeenCalled();
    });
});
