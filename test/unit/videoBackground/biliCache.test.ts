import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// test/unit/videoBackground/biliCache.test.ts
// 本地视频缓存：目录解析、统计、按歌/按 BV 查找、单条删除、按上限淘汰。

const require = createRequire(import.meta.url);
const { createBiliCache, fileStemOf } = require('../../../electron/videoBackground/biliCache.cjs');

let root: string;
let cache: { [name: string]: (...args: any[]) => any };

const writeEntry = (dir: string, stem: string, meta: Record<string, unknown>, bytes = 10) => {
    writeFileSync(path.join(dir, `${stem}.json`), JSON.stringify({ stem, ...meta }), 'utf8');
    writeFileSync(path.join(dir, `${stem}.m4s`), Buffer.alloc(bytes));
};

beforeAll(() => {
    root = mkdtempSync(path.join(tmpdir(), 'folia-video-background-'));
    cache = createBiliCache({ app: { getPath: () => root } });
});

afterAll(() => {
    rmSync(root, { recursive: true, force: true });
});

describe('缓存目录', () => {
    it('auto 落在 userData/video-background 并自动建目录', () => {
        const dir = cache.resolveDir({ mode: 'auto' });
        expect(dir).toBe(path.join(root, 'video-background'));
    });

    it('自定义路径必须是绝对路径', () => {
        expect(() => cache.resolveDir({ mode: 'custom', path: 'relative/dir' })).toThrow('path-not-absolute');
        expect(() => cache.resolveDir({ mode: 'custom', path: '' })).toThrow('no-custom-path');
    });

    it('文件名带上 bvid，同名不同版本不互相覆盖', () => {
        expect(fileStemOf('晴天', '周杰伦', 'BV1xx')).toBe('晴天 - 周杰伦--BV1xx');
        expect(fileStemOf('a/b:c', '', 'BV2')).toBe('a b c--BV2');
    });
});

describe('统计与查找', () => {
    const spec = { mode: 'auto', path: '' };

    beforeAll(() => {
        const dir = cache.resolveDir(spec);
        writeEntry(dir, '晴天--BV1a', { bvid: 'BV1a', title: '晴天', artist: '周杰伦' }, 100);
        writeEntry(dir, '七里香--BV1b', { bvid: 'BV1b', title: '七里香', artist: '周杰伦' }, 200);
        // 只有元数据没有视频的孤儿项不该被算进去
        mkdirSync(dir, { recursive: true });
        writeFileSync(path.join(dir, '孤儿--BV1c.json'), JSON.stringify({ stem: '孤儿--BV1c', bvid: 'BV1c' }));
    });

    it('统计只算有视频文件的条目', () => {
        const stats = cache.stats(spec);
        expect(stats.count).toBe(2);
        expect(stats.bytes).toBe(300);
        expect(stats.items.map((item: { bvid: string }) => item.bvid).sort()).toEqual(['BV1a', 'BV1b']);
    });

    it('按 BV 和按「歌名 + 歌手」都能找到', () => {
        expect(cache.findCached(spec, { bvid: 'BV1b' }).title).toBe('七里香');
        expect(cache.findCached(spec, { title: '晴天', artist: '周杰伦' }).bvid).toBe('BV1a');
        expect(cache.findCached(spec, { title: '晴天', artist: '别人' })).toBeNull();
    });

    it('删一条只影响那一条', () => {
        expect(cache.remove(spec, { bvid: 'BV1a' })).toBe(true);
        expect(cache.stats(spec).count).toBe(1);
        expect(cache.remove(spec, { bvid: 'BV1a' })).toBe(false);
    });

    it('超过上限按最久没用的先删', () => {
        const dir = cache.resolveDir(spec);
        writeEntry(dir, '老歌--BV1d', { bvid: 'BV1d', title: '老歌', artist: '' }, 500);
        const before = cache.stats(spec);
        // 上限设成比现有总量小一点，至少删掉一条
        const removed = cache.prune(spec, before.bytes - 100);
        expect(removed).toBeGreaterThanOrEqual(1);
        expect(cache.stats(spec).bytes).toBeLessThanOrEqual(before.bytes - 100);
    });

    it('清空后计数为 0', () => {
        cache.clear(spec);
        expect(cache.stats(spec).count).toBe(0);
    });
});
