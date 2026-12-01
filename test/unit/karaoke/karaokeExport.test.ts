import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { exportTakeAudio } from '../../../electron/karaokeExport.cjs';

// P3-2 干声导出：成品与干声必须落到不同文件，且格式不合法时直接报错（不先写盘）。
const dirs: string[] = [];
type FakeApp = { getPath: (name: string) => string; getAppPath: () => string };
const appOf = (root: string): FakeApp => ({ getPath: () => root, getAppPath: () => root });
const tempApp = (): FakeApp => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'folia-karaoke-export-'));
    dirs.push(root);
    return appOf(root);
};
afterEach(() => {
    while (dirs.length) fs.rmSync(dirs.pop()!, { recursive: true, force: true });
});

const wavBytes = () => new Uint8Array([1, 2, 3, 4]).buffer;

describe('karaoke export files', () => {
    it('writes the mixed take to mix.wav by default', async () => {
        const app = tempApp();
        const result = await exportTakeAudio({ app, id: 'mix1', wav: wavBytes(), format: 'wav' });
        expect(path.basename(result.filePath)).toBe('mix.wav');
        expect(result.size).toBe(4);
        expect(fs.readFileSync(result.filePath)).toEqual(Buffer.from([1, 2, 3, 4]));
    });

    it('writes the dry vocal to vocal.wav and leaves the mix alone', async () => {
        const app = tempApp();
        const result = await exportTakeAudio({ app, id: 'vocal1', wav: wavBytes(), format: 'wav', vocal: true });
        expect(path.basename(result.filePath)).toBe('vocal.wav');
        expect(fs.existsSync(result.filePath)).toBe(true);
        expect(fs.existsSync(path.join(path.dirname(result.filePath), 'mix.wav'))).toBe(false);
    });

    it('refuses unsupported formats before creating a take directory', async () => {
        const app = tempApp();
        await expect(exportTakeAudio({ app, id: 'bad', wav: wavBytes(), format: 'ogg' })).rejects.toThrow();
        expect(fs.existsSync(path.join(app.getPath('userData'), 'karaoke', 'takes', 'bad'))).toBe(false);
    });
});
