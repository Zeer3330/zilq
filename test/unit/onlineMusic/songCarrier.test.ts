// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import type { SongResult } from '@/types';
import { getAudioCarrier, getPlaybackSongKey, isAudioFromProvider, withAudioCarrier, withoutAudioCarrier } from '@/utils/appPlaybackGuards';
import { listSongCarrierSources, resolveSongCarrier, type SongCarrierDeps } from '@/services/onlineMusic/songCarrier';
import {
    forgetTriedCarriers,
    rememberCarrierTried,
    resetTriedCarriers,
    triedCarrierSourcesOf,
} from '@/services/onlineMusic/carrierTried';

// test/unit/onlineMusic/songCarrier.test.ts
// 「改由别的音源播放这首」：歌的身份不跟着音频走。这里只量这几条规则——候选怎么列、先答的先用、
// 一个音源答错不挡住别的、换过之后 key 不变。

const onlineSong = (providerId: string, id: string, name = 'A Song'): SongResult => ({
    id,
    name,
    artists: [{ id: 'artist', name: 'Artist' }],
    album: { id: 'album', name: 'Album' },
    durationMs: 200_000,
    sourceRef: { kind: 'online', providerId, mediaId: id },
});

const deps = (overrides: Partial<SongCarrierDeps> = {}): SongCarrierDeps => ({
    listTargets: () => [{ sourceId: 'lxmusic' }],
    resolve: async (sourceId, song) => onlineSong(sourceId, `wy:${song.id}`, song.name),
    ...overrides,
});

describe('the sources that could carry a song', () => {
    it('lists the ones that can answer now, and skips the ones that cannot', () => {
        const song = onlineSong('netease', '123');
        const listed = listSongCarrierSources(song, {}, deps({
            listTargets: () => [{ sourceId: 'lxmusic' }, { sourceId: 'other', unavailable: 'not-configured' }],
        }));
        expect(listed).toEqual(['lxmusic']);
    });

    it('has none for a song that is not an online one', () => {
        const local: SongResult = { id: 'x', name: 'File', artists: [], album: { id: 'a', name: '' }, durationMs: 1, sourceRef: { kind: 'local', mediaId: 'x' } };
        expect(listSongCarrierSources(local, {}, deps())).toEqual([]);
        expect(listSongCarrierSources(null, {}, deps())).toEqual([]);
    });
});

describe('resolving a carrier', () => {
    it('takes the first source that has the song, and keeps the song’s own identity', async () => {
        const song = onlineSong('netease', '123');
        const found = await resolveSongCarrier(song, {}, deps());
        expect(found?.sourceId).toBe('lxmusic');
        expect(found?.song.playbackVia?.song.sourceRef).toEqual({ kind: 'online', providerId: 'lxmusic', mediaId: 'wy:123' });
        // The queue, the heart and the history read this: it must not move.
        expect(getPlaybackSongKey(found!.song)).toBe('online:netease:123');
        expect(getPlaybackSongKey(found!.song)).toBe(getPlaybackSongKey(song));
    });

    it('passes over a source that fails, and answers null when none has it', async () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        const song = onlineSong('netease', '123');
        const thrown = await resolveSongCarrier(song, {}, deps({
            listTargets: () => [{ sourceId: 'broken' }, { sourceId: 'lxmusic' }],
            resolve: async (sourceId, asked) => {
                if (sourceId === 'broken') throw new Error('down');
                return onlineSong(sourceId, `wy:${asked.id}`);
            },
        }));
        expect(thrown?.sourceId).toBe('lxmusic');
        expect(warn).toHaveBeenCalled();
        warn.mockRestore();

        expect(await resolveSongCarrier(song, {}, deps({ resolve: async () => null }))).toBeNull();
    });

    it('does not ask a source it was told to skip, and goes on to the next one', async () => {
        const asked: string[] = [];
        const song = onlineSong('netease', '123');
        const found = await resolveSongCarrier(song, { exclude: ['lxmusic'] }, deps({
            listTargets: () => [{ sourceId: 'lxmusic' }, { sourceId: 'backup' }],
            resolve: async (sourceId, asked0) => {
                asked.push(sourceId);
                return onlineSong(sourceId, `wy:${asked0.id}`);
            },
        }));
        // 刚刚失败的那一家（或现在的载体）不再问：没有这一条，失败会被同一个音源反复接住。
        expect(asked).toEqual(['backup']);
        expect(found?.sourceId).toBe('backup');
        expect(listSongCarrierSources(song, { exclude: ['lxmusic', 'backup'] }, deps({
            listTargets: () => [{ sourceId: 'lxmusic' }, { sourceId: 'backup' }],
        }))).toEqual([]);
    });

    it('goes on to the next source for the ones that already failed once, and starts over when all did', async () => {
        // 命令面板连点两次、音质页再点一次：没有这份记录就会一遍遍撞回同一家。
        resetTriedCarriers();
        const asked: string[] = [];
        const song = onlineSong('netease', 'shared');
        const candidates = deps({
            listTargets: () => [{ sourceId: 'lxmusic' }, { sourceId: 'backup' }],
            resolve: async (sourceId, asked0) => {
                asked.push(sourceId);
                return onlineSong(sourceId, `wy:${asked0.id}`);
            },
        });
        expect((await resolveSongCarrier(song, {}, candidates))?.sourceId).toBe('lxmusic');

        // 这家放不出来：记一笔，下一次问的就是下一家。
        rememberCarrierTried(song, 'lxmusic');
        expect((await resolveSongCarrier(song, {}, candidates))?.sourceId).toBe('backup');
        expect(asked).toEqual(['lxmusic', 'backup']);

        // 两家都试过还问：从头再来一遍，而不是答「没有别的音源」。
        rememberCarrierTried(song, 'backup');
        expect((await resolveSongCarrier(song, {}, candidates))?.sourceId).toBe('lxmusic');
        expect(asked).toEqual(['lxmusic', 'backup', 'lxmusic']);
        resetTriedCarriers();
    });

    it('keeps the recorded failures out of the availability list, so the entry does not vanish', () => {
        resetTriedCarriers();
        const song = onlineSong('netease', 'kept');
        rememberCarrierTried(song, 'lxmusic');
        // 命令是否可用读的是这个列表：试失败一家不该让「改由其它音源播放」从命令面板里消失。
        expect(listSongCarrierSources(song, {}, deps())).toEqual(['lxmusic']);
        expect(triedCarrierSourcesOf(song)).toEqual(['lxmusic']);
        forgetTriedCarriers(song);
        expect(triedCarrierSourcesOf(song)).toEqual([]);
    });
});

describe('which source a song actually sounds from', () => {
    it('counts a song that is itself from the source (search-page play, no carrier)', () => {
        // 搜索页播放洛雪的酷狗歌：id 形如 kg:xxx，provider 是 lxmusic，没有 playbackVia。
        const lxSong = onlineSong('lxmusic', 'kg:b3a52a7a958bf0aed0ebfba2e9a818b7');
        expect(isAudioFromProvider(lxSong, 'lxmusic')).toBe(true);
        expect(isAudioFromProvider(lxSong, 'kugou')).toBe(false);
        expect(isAudioFromProvider(null, 'lxmusic')).toBe(false);
    });

    it('counts another provider’s song carried by the source', () => {
        const song = onlineSong('netease', '186016');
        const carried = withAudioCarrier(song, onlineSong('lxmusic', 'wy:186016'));
        expect(isAudioFromProvider(carried, 'lxmusic')).toBe(true);
        expect(isAudioFromProvider(carried, 'netease')).toBe(false);
    });

    it('follows the carrier, not the song, when a source song is carried elsewhere', () => {
        // 洛雪的歌反过来换源到别家：声音出自那家，音质页不该再显示洛雪。
        const lxSong = onlineSong('lxmusic', 'kg:xxx');
        const carried = withAudioCarrier(lxSong, onlineSong('qq', 'mid'));
        expect(isAudioFromProvider(carried, 'lxmusic')).toBe(false);
        expect(isAudioFromProvider(carried, 'qq')).toBe(true);
    });
});

describe('reading and writing the carrier on a song', () => {
    it('gives back the carrier only when it is an online song', () => {
        const song = onlineSong('netease', '123');
        const onlineCarrier = onlineSong('lxmusic', 'wy:123');
        expect(getAudioCarrier(withAudioCarrier(song, onlineCarrier))?.id).toBe('wy:123');

        const localCarrier: SongResult = { ...onlineSong('lxmusic', 'x'), sourceRef: { kind: 'local', mediaId: 'x' } };
        expect(getAudioCarrier(withAudioCarrier(song, localCarrier))).toBeNull();
        expect(getAudioCarrier(song)).toBeNull();
    });

    it('never builds a chain, and can take the carrier off again', () => {
        const song = onlineSong('netease', '123');
        const carrier = withAudioCarrier(onlineSong('lxmusic', 'wy:123'), onlineSong('qq', 'mid'));
        const carried = withAudioCarrier(song, carrier);
        expect(carried.playbackVia?.song.playbackVia).toBeUndefined();
        expect(withoutAudioCarrier(carried).playbackVia).toBeUndefined();
        expect(getPlaybackSongKey(withoutAudioCarrier(carried))).toBe('online:netease:123');
    });
});
