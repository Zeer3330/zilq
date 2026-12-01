import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SongResult } from '../../../src/types';

// 下载的信息源：洛雪只是音频载体；歌的身份/封面/歌词要从对应平台的官方音源取。
// 这里只核对「按平台键和平台 id 精确问官方详情」，以及官方答不上来时不挡住下载。

const mocks = vi.hoisted(() => ({
    getSongDetail: vi.fn(async () => null as SongResult | null),
}));

vi.mock('../../../src/services/onlineMusic/omni', () => ({ omni: { getSongDetail: mocks.getSongDetail } }));

import { officialSongOf } from '../../../src/services/onlineMusic/officialSongInfo';

const lxSong = (platform: string, id: string): SongResult => ({
    id,
    name: '晴天',
    artists: [{ id: 0, name: '周杰伦' }],
    album: { id: 0, name: '叶惠美', coverUrl: 'https://lx.example/cover.jpg' },
    durationMs: 269000,
    sourceRef: {
        kind: 'online', providerId: 'lxmusic', mediaId: id,
        providerData: { platformKey: platform },
    },
} as unknown as SongResult);

const officialSong = (providerId: string, id: string): SongResult => ({
    ...lxSong('tx', id),
    id,
    album: { id: 0, name: '叶惠美', coverUrl: 'https://official.example/cover.jpg' },
    sourceRef: { kind: 'online', providerId, mediaId: id },
} as unknown as SongResult);

beforeEach(() => {
    mocks.getSongDetail.mockReset();
    mocks.getSongDetail.mockResolvedValue(null);
});

describe('officialSongOf', () => {
    it('asks the matching official provider with the platform id only', async () => {
        const detail = officialSong('qq', '0039MnYb0qxYhV');
        mocks.getSongDetail.mockResolvedValueOnce(detail);
        const song = lxSong('tx', 'tx:0039MnYb0qxYhV');

        expect(await officialSongOf(song)).toBe(detail);
        expect(mocks.getSongDetail).toHaveBeenCalledWith('qq', '0039MnYb0qxYhV');
    });

    it('never substitutes an answer from a different provider', async () => {
        mocks.getSongDetail.mockResolvedValueOnce(officialSong('netease', '123'));
        // 形状对得上的酷狗 hash（32 位十六进制）；形状不对的 id 现在直接不映射，见下一条。
        const hash = 'abcdefabcdefabcdefabcdefabcdef12';
        const song = lxSong('kg', `kg:${hash}`);

        expect(await officialSongOf(song)).toBe(song);
        expect(mocks.getSongDetail).toHaveBeenCalledWith('kugou', hash);
    });

    it('does not ask anyone for an id the platform would not recognise', async () => {
        // 平台表里带形状校验：不合规的 id 喂给官方接口只会换回一个错东西，不如用洛雪自己的信息。
        const song = lxSong('kg', 'kg:abcdef');
        expect(await officialSongOf(song)).toBe(song);
        expect(mocks.getSongDetail).not.toHaveBeenCalled();
    });

    it('keeps the lxmusic song when the official provider cannot answer', async () => {
        const song = lxSong('wy', 'wy:2668397359');
        expect(await officialSongOf(song)).toBe(song);
        expect(mocks.getSongDetail).toHaveBeenCalledWith('netease', '2668397359');
    });

    it('passes an already official song through without asking anyone', async () => {
        const song = officialSong('netease', '2668397359');
        expect(await officialSongOf(song)).toBe(song);
        expect(mocks.getSongDetail).not.toHaveBeenCalled();
    });
});
