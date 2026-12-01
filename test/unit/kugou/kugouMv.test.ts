import { describe, expect, it, vi } from 'vitest';
import type { FoliumSourceDef } from '@folia/folium';
import { createKugouSource } from '../../../sources/kugou/core/kugouProvider';
import type { KugouTransport } from '../../../sources/kugou/core/kugouTransport';

// test/unit/kugou/kugouMv.test.ts
// 酷狗 MV 搜索的字段解析：`Pic`/`ErectPic` 给的是唱片占位图，`ThumbGif` 才是真剧照；
// UGC 视频的 ThumbGif 常为空，这时用 video_detail 的 cover 补真剧照。

const mockTransport = (searchAnswer: unknown, detailAnswer: unknown = {}): KugouTransport => ({
    runtime: 'electron',
    request: vi.fn(async (operation: string) => {
        if (operation === 'search') return searchAnswer;
        if (operation === 'video_detail') return detailAnswer;
        return {};
    }) as KugouTransport['request'],
    anonymousSearch: vi.fn(async () => ({})),
    legacyPlayInfo: vi.fn(async () => ({})),
    hasAuthenticatedSearchSession: () => false,
    hasVipSession: () => false,
    userId: () => '',
    sessionToken: () => undefined,
    forgetAccount: () => {},
    getAvailability: () => ({ available: true, reasons: [], configured: true }) as unknown as ReturnType<KugouTransport['getAvailability']>,
});

const source = (answer: unknown, detailAnswer?: unknown): FoliumSourceDef => createKugouSource({
    text: key => ({ key, values: {} }) as unknown as ReturnType<Parameters<typeof createKugouSource>[0]['text']>,
    translate: key => key,
    error: ((code: string, message: string) => Object.assign(new Error(message), { code })) as Parameters<typeof createKugouSource>[0]['error'],
    isPureMusicText: () => false,
}, mockTransport(answer, detailAnswer));

const searchMvs = async (sourceDef: FoliumSourceDef) => {
    const mv = sourceDef.capabilities['video.mv@1'];
    if (!mv) throw new Error('no video.mv@1 capability');
    return mv.searchMvs('如果', 20, 0);
};

describe('酷狗 MV 搜索', () => {
    it('封面优先取 ThumbGif 剧照并转成 https', async () => {
        const page = await searchMvs(source({
            data: {
                lists: [{
                    MvID: 592103,
                    MvName: '稻香',
                    MvHash: 'FE06D19D564ECF0A16FC72447E1E82E5',
                    SingerName: '周杰伦',
                    Duration: 224,
                    Pic: '20190907194008536581.jpg',
                    ErectPic: '20240102210344637858.jpg',
                    ThumbGif: 'http://musiclibpicbssdl.cloud.kugou.com/543c832d25c459f583cdb54b35b7e553.gif',
                }],
                total: 1,
            },
        }));
        expect(page.items).toHaveLength(1);
        expect(page.items[0].coverUrl).toBe('https://musiclibpicbssdl.cloud.kugou.com/543c832d25c459f583cdb54b35b7e553.gif');
    });

    it('没有 ThumbGif 时才回落到 Pic', async () => {
        const page = await searchMvs(source({
            data: {
                lists: [{
                    MvID: 592103,
                    MvName: '稻香',
                    MvHash: 'FE06D19D564ECF0A16FC72447E1E82E5',
                    Duration: 224,
                    Pic: '20190907194008536581.jpg',
                }],
            },
        }));
        expect(page.items[0].coverUrl).toBe('https://c1.kgimg.com/stdmusic/1024/20190907/20190907194008536581.jpg');
    });

    it('ThumbGif 为空时用 video_detail 的剧照，不显示唱片占位图', async () => {
        const page = await searchMvs(source({
            data: {
                lists: [{
                    MvID: 14525062,
                    MvName: '再等一万年 - 方畅',
                    MvHash: '311593C706D01A39FEF00D8087FC042F',
                    Pic: '20260214002712105790.jpg',
                }],
                total: 1,
            },
        }, {
            data: [{
                video_id: '14525062',
                cover: 'http://imge.kugou.com/mvpic/48/55/48555b83455dc70a6f6b67e517b457fb.jpg',
            }],
        }));
        expect(page.items[0].coverUrl).toBe('https://imge.kugou.com/mvpic/48/55/48555b83455dc70a6f6b67e517b457fb.jpg');
    });

    it('详情接口按 MvID 对号入座，不串到别的候选', async () => {
        const page = await searchMvs(source({
            data: {
                lists: [
                    { MvID: 11, MvName: '甲', MvHash: 'AAA', Pic: '20260214002712105790.jpg' },
                    { MvID: 22, MvName: '乙', MvHash: 'BBB', Pic: '20260214002712105790.jpg' },
                ],
                total: 2,
            },
        }, {
            data: [{ video_id: '22', cover: 'http://imge.kugou.com/mvpic/aa/bb/aabb.jpg' }],
        }));
        expect(page.items.map(item => item.coverUrl)).toEqual([
            'https://c1.kgimg.com/stdmusic/1024/20260214/20260214002712105790.jpg',
            'https://imge.kugou.com/mvpic/aa/bb/aabb.jpg',
        ]);
    });

    it('时长按秒换算成毫秒，歌手优先取 Singers 数组', async () => {
        const page = await searchMvs(source({
            data: {
                lists: [{
                    MvID: 592103,
                    MvName: '稻香',
                    MvHash: 'FE06D19D564ECF0A16FC72447E1E82E5',
                    Duration: 224,
                    Singers: [{ name: '周杰伦' }],
                    SingerName: '周杰伦',
                }],
            },
        }));
        expect(page.items[0].durationMs).toBe(224000);
        expect(page.items[0].artists).toEqual(['周杰伦']);
    });
});
