// @vitest-environment node
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { SongResult } from '@/types';
import {
    SONG_PLATFORMS,
    lxPlatformOf,
    officialIdentityOf,
    platformOfKey,
    platformOfProvider,
} from '@/services/onlineMusic/songPlatforms';

// test/unit/onlineMusic/songPlatforms.test.ts
// 「洛雪平台键 ↔ 内置音源」只剩这一张表：歌词路由、下载元信息、身份包装都读它。
// 除了表本身，还要和音源侧那份（sources/lxmusic/client/lxCounterparts.ts 的反向表）对齐——
// 两边不一致时，会出现「按酷狗取歌词、按网易取详情」这种错，而且只在一部分歌上出现。

const ROOT = path.resolve(__dirname, '../../..');
const read = (file: string) => readFileSync(path.join(ROOT, file), 'utf8');

const lxSong = (id: string, extra: Partial<SongResult> = {}): SongResult => ({
    id,
    name: 'A Song',
    artists: [{ id: 'a', name: 'Artist' }],
    album: { id: 'al', name: 'Album' },
    durationMs: 200_000,
    sourceRef: { kind: 'online', providerId: 'lxmusic', mediaId: id },
    ...extra,
});

describe('the one platform table', () => {
    it('maps both ways, and knows nothing about a platform it has no source for', () => {
        expect(platformOfKey('kg')?.providerId).toBe('kugou');
        expect(platformOfKey('TX')?.providerId).toBe('qq');
        expect(platformOfProvider('netease')?.key).toBe('wy');
        // 酷我没有内置音源：表的两个方向都必须说没有，而不是猜一个。
        expect(platformOfKey('kw')).toBeNull();
        expect(platformOfProvider('kugou-fake')).toBeNull();
        expect(platformOfKey('')).toBeNull();
    });

    it('reads the platform from the id prefix or from what the source declared', () => {
        expect(lxPlatformOf(lxSong('kg:b3a52a7a958bf0aed0ebfba2e9a818b7'))?.nativeId).toBe('b3a52a7a958bf0aed0ebfba2e9a818b7');
        const declared = lxSong('b3a52a7a958bf0aed0ebfba2e9a818b7', {
            sourceRef: { kind: 'online', providerId: 'lxmusic', mediaId: 'b3a52a7a958bf0aed0ebfba2e9a818b7', providerData: { platformKey: 'kg' } },
        });
        expect(lxPlatformOf(declared)?.platform.providerId).toBe('kugou');
        // 不是洛雪的歌、或 id 根本不是平台的 id：都不映射，交给洛雪自己。
        expect(lxPlatformOf({ ...lxSong('wy:123'), sourceRef: { kind: 'online', providerId: 'netease', mediaId: '123' } })).toBeNull();
        expect(lxPlatformOf(lxSong('kg:not-a-hash'))).toBeNull();
        expect(lxPlatformOf(lxSong('kw:123'))).toBeNull();
        expect(lxPlatformOf(null)).toBeNull();
    });
});

describe('the official view of a source song', () => {
    it('swaps the identity and the exact-id field, and keeps what is shown', () => {
        const official = officialIdentityOf(lxSong('kg:B3A52A7A958BF0AED0EBFBA2E9A818B7'));
        expect(official?.providerId).toBe('kugou');
        expect(official?.song.id).toBe('B3A52A7A958BF0AED0EBFBA2E9A818B7');
        expect(official?.song.kgHash).toBe('b3a52a7a958bf0aed0ebfba2e9a818b7');
        expect(official?.song.sourceRef).toEqual({
            kind: 'online',
            providerId: 'kugou',
            mediaId: 'B3A52A7A958BF0AED0EBFBA2E9A818B7',
        });
        expect(official?.song.name).toBe('A Song');

        const qq = officialIdentityOf(lxSong('tx:003cSpLc3tIjnt'));
        expect(qq?.song.qqMid).toBe('003cSpLc3tIjnt');
        expect(qq?.song.sourceRef).toEqual({ kind: 'online', providerId: 'qq', mediaId: '003cSpLc3tIjnt' });
    });
});

describe('the source side declares the same mapping', () => {
    it('matches sources/lxmusic/client/lxCounterparts.ts both ways', () => {
        // 音源侧那张表是它自己的能力声明（别家 id → 洛雪平台键），方向相反，但必须一一对上。
        const file = read('sources/lxmusic/client/lxCounterparts.ts');
        const declared = [...file.matchAll(/^\s*(\w+):\s*'(\w+)',$/gm)]
            .filter(([, providerId]) => SONG_PLATFORMS.some(platform => platform.providerId === providerId))
            .map(([, providerId, key]) => `${providerId}=${key}`)
            .sort();
        const expected = SONG_PLATFORMS.map(platform => `${platform.providerId}=${platform.key}`).sort();
        expect(declared).toEqual(expected);
    });
});
