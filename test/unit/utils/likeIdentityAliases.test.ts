// @vitest-environment node
import { describe, expect, it } from 'vitest';
import type { SongResult } from '@/types';
import {
    getPlaybackSongKey,
    getUnifiedLikeKey,
    getUnifiedLikeKeys,
    isSamePlaybackSong,
    withAudioCarrier,
} from '@/utils/appPlaybackGuards';

// test/unit/utils/likeIdentityAliases.test.ts
// 同一首歌的两个身份：洛雪歌（online:lxmusic:kg:H）和它的官方身份（online:kugou:H）。
// 包装条件以前按「当前登录平台」变，历史与旧红心可能落在任一边；这里锁住「两个键都认」，
// 以及串行用的键按规范身份（官方那一个）算，免得同一首歌两种身份各跑一次请求。

const officialSong = (providerId: string, id: string): SongResult => ({
    id,
    name: '晴天',
    artists: [{ id: 'a', name: '周杰伦' }],
    album: { id: 'al', name: '叶惠美' },
    durationMs: 269_000,
    sourceRef: { kind: 'online', providerId, mediaId: id },
});

const lxSong = (id: string): SongResult => officialSong('lxmusic', id);

const HASH = 'b3a52a7a958bf0aed0ebfba2e9a818b7';

describe('the two identities of one song', () => {
    it('reads a heart stored under either side', () => {
        const lx = lxSong(`kg:${HASH}`);
        const official = officialSong('kugou', HASH);
        expect(getUnifiedLikeKeys(lx)).toEqual([`online:lxmusic:kg:${HASH}`, `online:kugou:${HASH}`]);
        expect(getUnifiedLikeKeys(official)).toEqual([`online:kugou:${HASH}`, `online:lxmusic:kg:${HASH}`]);
        // 串行用的键是同一把：两种身份下的同一次点击不会各跑一次。
        expect(getUnifiedLikeKey(lx)).toBe(getUnifiedLikeKey(official));
        expect(getUnifiedLikeKey(lx)).toBe(`online:kugou:${HASH}`);
    });

    it('leaves a song with no official counterpart alone', () => {
        // 酷我没有内置音源：没有官方身份，只有它自己那一个键。
        const kuwo = lxSong('kw:123456');
        expect(getUnifiedLikeKeys(kuwo)).toEqual(['online:lxmusic:kw:123456']);
        expect(getUnifiedLikeKey(kuwo)).toBe('online:lxmusic:kw:123456');
        // 官方歌 id 形状不对（不是 hash）时也不造一个洛雪键出来。
        const broken = officialSong('kugou', 'not-a-hash');
        expect(getUnifiedLikeKeys(broken)).toEqual(['online:kugou:not-a-hash']);
    });

    it('keeps the carrier from making it another song', () => {
        const lx = lxSong(`kg:${HASH}`);
        const carried = withAudioCarrier(officialSong('kugou', HASH), lx);
        expect(getPlaybackSongKey(carried)).toBe(`online:kugou:${HASH}`);
        expect(isSamePlaybackSong(carried, officialSong('kugou', HASH))).toBe(true);
        expect(getUnifiedLikeKeys(carried)).toEqual([`online:kugou:${HASH}`, `online:lxmusic:kg:${HASH}`]);
    });
});
