import { describe, expect, it, vi } from 'vitest';
import { createKugouExplore } from '../../../sources/kugou/core/kugouExplore';
import type { FoliumSourceCollection, FoliumSourceSong } from '@/mods/folium/sources/contract';

// test/unit/onlineMusic/kugouExplore.test.ts
// 酷狗「每日推荐 / 猜你喜欢」跟网易云的同名歌曲栏一样：交出歌曲条目与 song-grid，
// 不再是只有一张虚拟歌单大卡的 lead 栏。个性化歌曲卡流每轮抽 12 张（固定四张 + 各类随机，
// 随机部分避开上一轮），平台每轮给新 seed / 新歌；推荐歌单恢复成 row-fit 单栏。

const songOf = (id: string): FoliumSourceSong => ({
    id,
    title: `Song ${id}`,
    artist: 'Singer',
    duration: 200_000,
    album: { id: `album-${id}`, title: 'Album', coverUrl: `http://img/${id}.jpg` },
} as unknown as FoliumSourceSong);

const collectionOf = (id: string): FoliumSourceCollection => ({
    id,
    title: `Collection ${id}`,
    type: 'playlist',
} as unknown as FoliumSourceCollection);

const virtual = {
    daily: async () => ({ collection: collectionOf('daily'), songs: [songOf('d1'), songOf('d2')] }),
    guess: async () => ({ collection: collectionOf('guess'), songs: [songOf('g1')] }),
    rank: (info: { id: string }) => collectionOf(info.id),
};

/** 卡流标题带不可见的轮次标记；比较时去掉，断言平台原文。 */
const visibleTitle = (section: { title: unknown }): string => String(section.title).replace(/\u200B/g, '');

describe('Kugou explore song shelves', () => {
    it('lays daily recommendations and guess-you-like out as song grids', async () => {
        const explore = createKugouExplore({
            song: raw => songOf(String((raw as { id?: unknown }).id ?? '')),
            collection: raw => collectionOf(String((raw as { id?: unknown }).id ?? '')),
            request: vi.fn(async () => []),
            virtual,
        });

        const page = await explore.getFeed();
        const daily = page.sections.find(section => section.id === 'daily');
        const guess = page.sections.find(section => section.id === 'guess');

        expect(daily).toMatchObject({ form: 'song-grid', title: '每日推荐' });
        expect(daily?.items.map(item => (item.kind === 'song' ? item.song.id : null))).toEqual(['d1', 'd2']);
        expect(guess).toMatchObject({ form: 'song-grid', title: '猜你喜欢' });
        expect(guess?.items.map(item => (item.kind === 'song' ? item.song.id : null))).toEqual(['g1']);
    });

    it('lays out a fixed four cards plus category picks in the card stream', async () => {
        // 每轮固定 46 种子卡 / 93 相似推荐 / 1 私人专属好歌 / 22 红心，其余按类别随机；
        // 标题原样用 rec_desc，不写死文案。
        const request = vi.fn(async (operation: string, params?: Record<string, unknown>) => {
            if (operation !== 'top_card') return [];
            const cardId = Number(params?.card_id);
            return { data: { rec_desc: `卡${cardId}`, song_list: [{ id: `card-${cardId}` }] } };
        });
        const explore = createKugouExplore({
            song: raw => songOf(String((raw as { id?: unknown }).id ?? '')),
            collection: raw => collectionOf(String((raw as { id?: unknown }).id ?? '')),
            request,
            virtual,
        });

        const page = await explore.getFeed();
        const cards = page.sections.filter(section => section.id.startsWith('kugou-card-r1-'));
        // 4 张固定 + 个人化 3 + 精选 2 + 音质 2 + 场景 1
        expect(cards).toHaveLength(12);
        expect(cards.slice(0, 4).map(section => section.id)).toEqual([
            'kugou-card-r1-46', 'kugou-card-r1-93', 'kugou-card-r1-1', 'kugou-card-r1-22',
        ]);
        expect(cards.map(visibleTitle).slice(0, 4)).toEqual(['卡46', '卡93', '卡1', '卡22']);
        expect(cards.every(section => section.form === 'song-grid')).toBe(true);
        // 本轮内不重复，每栏都有歌
        const ids = cards.map(section => section.id.slice('kugou-card-r1-'.length));
        expect(new Set(ids).size).toBe(12);
        expect(cards.every(section => section.items.length === 1)).toBe(true);
    });

    it('gives every load-more round a fresh random set that never repeats the last one', async () => {
        // 每轮重新抽卡：固定四张照旧，随机的八张与上一轮不重叠；标题带零宽标记让宿主按 push 顺序追加。
        let round = 0;
        const request = vi.fn(async (operation: string, params?: Record<string, unknown>) => {
            if (operation !== 'top_card') return [];
            const cardId = Number(params?.card_id);
            return { data: { rec_desc: `卡${cardId}`, song_list: [{ id: `r${round}-card-${cardId}` }] } };
        });
        const explore = createKugouExplore({
            song: raw => songOf(String((raw as { id?: unknown }).id ?? '')),
            collection: raw => collectionOf(String((raw as { id?: unknown }).id ?? '')),
            request,
            virtual,
        });

        round = 1;
        const first = await explore.getFeed();
        expect(first.nextCursor).toBe('2');
        round = 2;
        const second = await explore.getFeed('2');
        expect(second.nextCursor).toBe('3');

        const cardsOf = (prefix: string, sections: typeof first.sections) => sections
            .filter(section => section.id.startsWith(prefix))
            .map(section => section.id.slice(prefix.length));
        const round1 = cardsOf('kugou-card-r1-', first.sections);
        const round2 = cardsOf('kugou-card-r2-', second.sections);
        expect(round1).toHaveLength(12);
        expect(round2).toHaveLength(12);
        // 固定四张每轮都在，且在每轮最前
        expect(round1.slice(0, 4)).toEqual(['46', '93', '1', '22']);
        expect(round2.slice(0, 4)).toEqual(['46', '93', '1', '22']);
        // 随机部分：本轮不与上一轮出现同一张卡
        expect(round1.slice(4).filter(id => round2.slice(4).includes(id))).toEqual([]);
        // 平台每轮给新歌
        const seed = second.sections.find(section => section.id === 'kugou-card-r2-46');
        expect(seed?.items.map(item => (item.kind === 'song' ? item.song.id : null))).toEqual(['r2-card-46']);
    });

    it('restores the recommend playlists as one row-fit shelf with previews', async () => {
        const request = vi.fn(async (operation: string, params?: Record<string, unknown>) => {
            if (operation === 'explore_recommend') {
                return { data: { special_list: [
                    { specialname: '原唱一开口，熟悉的感觉就回来了', global_collection_id: 'gc-1', specialid: 's-1' },
                    { specialname: '今天听点不一样的', global_collection_id: 'gc-2', specialid: 's-2' },
                ] } };
            }
            if (operation === 'playlist_track_all') {
                const id = String(params?.id ?? '');
                return [{ id: `song-${id}`, songname: `Song ${id}`, singername: 'Singer' }];
            }
            return [];
        });
        const explore = createKugouExplore({
            song: raw => songOf(String((raw as { id?: unknown }).id ?? '')),
            collection: raw => collectionOf(String((raw as { specialid?: unknown }).specialid ?? (raw as { id?: unknown }).id ?? '')),
            request,
            virtual: { daily: async () => ({ collection: collectionOf('daily'), songs: [] }), guess: async () => ({ collection: collectionOf('guess'), songs: [] }), rank: info => collectionOf(info.id) },
        });

        const page = await explore.getFeed();
        const recommend = page.sections.find(section => section.id === 'recommend');
        expect(recommend).toMatchObject({ title: '推荐歌单', form: 'row-fit' });
        expect(recommend?.items).toHaveLength(2);
        expect(recommend?.items[0]).toMatchObject({ kind: 'collection' });
        expect(recommend?.items[0]).toHaveProperty('preview');
    });

    it('orders daily → guess → ranks → playlists before the card stream, and load-more reads only cards', async () => {
        const seen: Array<[string, Record<string, unknown> | undefined]> = [];
        const request = vi.fn(async (operation: string, params?: Record<string, unknown>) => {
            seen.push([operation, params]);
            if (operation === 'top_card') {
                const cardId = Number(params?.card_id);
                return { data: { rec_desc: `卡 ${cardId}`, song_list: [{ id: `card-${cardId}` }] } };
            }
            if (operation === 'rank_list') return [{ rankid: 6666, rankname: '飙升榜' }];
            if (operation === 'explore_recommend') return [{ global_collection_id: 'gcid-1', specialname: '歌单 A' }];
            return [];
        });
        const invalidate = vi.fn();
        const explore = createKugouExplore({
            song: raw => songOf(String((raw as { id?: unknown }).id ?? '')),
            collection: raw => collectionOf(String(
                (raw as { id?: unknown }).id ?? (raw as { global_collection_id?: unknown }).global_collection_id ?? '',
            )),
            request,
            invalidate,
            virtual: {
                daily: async () => ({ collection: collectionOf('daily'), songs: [songOf('d1')] }),
                guess: async () => ({ collection: collectionOf('guess'), songs: [songOf('g1')] }),
                rank: info => collectionOf(info.id),
            },
        });

        const page = await explore.getFeed();
        expect(invalidate).toHaveBeenCalledTimes(1);
        // 固定栏目按这个顺序，卡流接在最后；新歌速递与主题音乐不再单独挂栏。
        const order = page.sections.map(section => section.id);
        expect(order.slice(0, 4)).toEqual(['daily', 'guess', 'ranks', 'recommend']);
        expect(order.slice(4).every(id => id.startsWith('kugou-card-r1-'))).toBe(true);
        expect(seen.some(([operation]) => operation === 'top_song' || operation === 'theme_music')).toBe(false);

        seen.length = 0;
        invalidate.mockClear();
        await explore.getFeed('cursor');
        expect(invalidate).not.toHaveBeenCalled();
        expect(seen.some(([operation]) => operation !== 'top_card')).toBe(false);
    });
});
