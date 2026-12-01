import { describe, expect, it } from 'vitest';
import type { SongResult } from '../../../src/types';
import { officialLyricsSongOf } from '../../../src/services/onlineMusic/lxOfficialLyrics';

// 洛雪歌按实际平台取歌词：把 kg:/tx:/wy: 的洛雪歌解析成官方平台视角的 song。

const lxSong = (id: string, extra: Partial<SongResult> = {}): SongResult => ({
    id,
    name: '如果',
    artists: [{ id: 'a', name: '周柏豪' }],
    album: { id: 'al', name: '如果' },
    durationMs: 221000,
    sourceRef: { kind: 'online', providerId: 'lxmusic', mediaId: id },
    ...extra,
} as SongResult);

describe('officialLyricsSongOf', () => {
    it('maps a Kugou carrier to the kugou provider with the exact hash', () => {
        const hash = 'aeda4ed89c4f6b90c04d105ea276e4db';
        const result = officialLyricsSongOf(lxSong(`kg:${hash}`));
        expect(result).not.toBeNull();
        expect(result!.providerId).toBe('kugou');
        expect(result!.song.id).toBe(hash);
        expect(result!.song.kgHash).toBe(hash);
        expect(result!.song.sourceRef).toMatchObject({ kind: 'online', providerId: 'kugou', mediaId: hash });
        // 展示数据保留
        expect(result!.song.name).toBe('如果');
        expect(result!.song.artists[0].name).toBe('周柏豪');
        expect(result!.song.durationMs).toBe(221000);
    });

    it('maps a QQ carrier to the qq provider with the songmid', () => {
        const result = officialLyricsSongOf(lxSong('tx:004RN3m42W3vGn'));
        expect(result).not.toBeNull();
        expect(result!.providerId).toBe('qq');
        expect(result!.song.id).toBe('004RN3m42W3vGn');
        expect(result!.song.qqMid).toBe('004RN3m42W3vGn');
    });

    it('maps a NetEase carrier to the netease provider with the numeric id', () => {
        const result = officialLyricsSongOf(lxSong('wy:3440441479'));
        expect(result).not.toBeNull();
        expect(result!.providerId).toBe('netease');
        expect(result!.song.id).toBe('3440441479');
    });

    it('returns null for a non-lxmusic song', () => {
        const song = { ...lxSong('aeda4ed89c4f6b90c04d105ea276e4db'), sourceRef: { kind: 'online', providerId: 'kugou', mediaId: 'x' } } as SongResult;
        expect(officialLyricsSongOf(song)).toBeNull();
    });

    it('returns null for a platform with no built-in source (kuwo)', () => {
        expect(officialLyricsSongOf(lxSong('kw:abc'))).toBeNull();
    });

    it('returns null when the native id shape is wrong', () => {
        expect(officialLyricsSongOf(lxSong('kg:not-a-hash'))).toBeNull();
        expect(officialLyricsSongOf(lxSong('wy:0'))).toBeNull();
        expect(officialLyricsSongOf(lxSong('tx:ab'))).toBeNull();
    });

    it('returns null when the id has no platform separator', () => {
        expect(officialLyricsSongOf(lxSong('aeda4ed89c4f6b90c04d105ea276e4db'))).toBeNull();
    });
});
