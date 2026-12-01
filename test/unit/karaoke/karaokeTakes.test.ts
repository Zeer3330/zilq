import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const {
    listKaraokeTakes,
    deleteKaraokeTake,
    readKaraokeTakeWav,
} = require('../../../electron/karaokeTakes.cjs') as {
    listKaraokeTakes: (args: { app: unknown }) => Promise<KaraokeTakeSummary[]>;
    deleteKaraokeTake: (args: { app: unknown; id: string }) => Promise<{ deleted: boolean }>;
    readKaraokeTakeWav: (args: { app: unknown; id: string }) => Promise<ArrayBuffer>;
};

describe('我的作品 IPC 辅助', () => {
    let root = '';
    const app = { getPath: () => root };

    beforeAll(() => {
        root = fs.mkdtempSync(path.join(os.tmpdir(), 'folia-takes-'));
        const dir = path.join(root, 'karaoke', 'takes');
        fs.mkdirSync(path.join(dir, 'new'), { recursive: true });
        fs.mkdirSync(path.join(dir, 'old'), { recursive: true });
        fs.mkdirSync(path.join(dir, '..bad'), { recursive: true });
        fs.writeFileSync(path.join(dir, 'new', 'take.json'), JSON.stringify({
            song: 'New', artist: 'A', total: 88, bestCombo: 7, durationMs: 1000, createdAt: '2026-11-30T10:00:00.000Z',
        }));
        fs.writeFileSync(path.join(dir, 'new', 'mix.wav'), Buffer.alloc(64, 1));
        fs.writeFileSync(path.join(dir, 'old', 'take.json'), JSON.stringify({ song: 'Old', total: 60, createdAt: '2026-11-29T10:00:00.000Z' }));
        fs.writeFileSync(path.join(dir, 'old', 'mix.wav'), Buffer.alloc(32, 2));
    });

    afterAll(() => fs.rmSync(root, { recursive: true, force: true }));

    it('列出作品：按时间倒序、跳过非法目录、标出有没有成品', async () => {
        const takes = await listKaraokeTakes({ app });
        expect(takes.map(take => take.id)).toEqual(['new', 'old']);
        expect(takes[0]).toMatchObject({ songTitle: 'New', artist: 'A', score: 88, bestCombo: 7, hasWav: true });
    });

    it('读字节与删除都限制在固定目录里', async () => {
        const bytes = await readKaraokeTakeWav({ app, id: 'new' });
        expect(bytes.byteLength).toBe(64);
        await expect(readKaraokeTakeWav({ app, id: '../new' })).rejects.toThrow();
        await expect(deleteKaraokeTake({ app, id: '../../evil' })).rejects.toThrow();
        expect((await deleteKaraokeTake({ app, id: 'old' })).deleted).toBe(true);
        expect((await listKaraokeTakes({ app })).map(take => take.id)).toEqual(['new']);
    });
});
