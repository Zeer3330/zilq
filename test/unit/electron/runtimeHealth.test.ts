import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// test/unit/electron/runtimeHealth.test.ts
// The scan must answer from the files the worker reads, and only first-party windows may ask it or
// write a repaired model. A renderer-supplied path is never accepted as a repair target.

const require = createRequire(import.meta.url);
const { createRuntimeHealthHost } = require('../../../electron/selfcheck/host.cjs');

type Handler = (event: unknown, ...args: unknown[]) => unknown;

const osLabels: Record<string, string> = { darwin: 'mac', win32: 'win' };
const osName = osLabels[process.platform] ?? process.platform;
const osArch = `${osName}-${process.arch}`;
const mnnNames: Record<string, string> = { win32: 'folia_mnn.dll', darwin: 'libfolia_mnn.dylib' };
const mnnFile = mnnNames[process.platform] ?? 'libfolia_mnn.so';
const ffmpegFile = osName === 'win' ? 'ffmpeg.exe' : 'ffmpeg';

let root: string;
let handlers: Map<string, Handler>;
const trusted = { sender: 'trusted' };
const untrusted = { sender: 'other' };

beforeAll(() => {
    root = mkdtempSync(path.join(tmpdir(), 'folia-selfcheck-'));
    mkdirSync(path.join(root, 'build', 'mnn', osArch), { recursive: true });
    writeFileSync(path.join(root, 'build', 'mnn', osArch, mnnFile), 'runtime');
    mkdirSync(path.join(root, 'build', 'ffmpeg', osArch), { recursive: true });
    writeFileSync(path.join(root, 'build', 'ffmpeg', osArch, ffmpegFile), 'binary');
    mkdirSync(path.join(root, 'build', 'steam-audio', osArch), { recursive: true });
    writeFileSync(path.join(root, 'build', 'steam-audio', osArch, 'phonon.dll'), 'library');
    mkdirSync(path.join(root, 'dist-mods', 'netease'), { recursive: true });
    mkdirSync(path.join(root, 'dist-mods', 'qq'), { recursive: true });

    handlers = new Map();
    createRuntimeHealthHost({
        ipcMain: { handle: (channel: string, handler: Handler) => handlers.set(channel, handler) },
        isTrustedSender: (event: unknown) => event === trusted,
        packaged: false,
        appRoot: root,
        getDownloadModelsDir: () => path.join(root, 'userData', 'components', 'models'),
        getBundledSourceIds: () => ['netease', 'qq', 'kugou'],
        readGpuInfo: async () => ({ gpuDevice: [{ active: true, deviceString: 'Discrete GPU' }] }),
    });
});

afterAll(() => rmSync(root, { recursive: true, force: true }));

describe('runtime health scan', () => {
    it('refuses a scanner that is not a first-party window', () => {
        expect(() => handlers.get('runtime-health-scan')?.(untrusted)).toThrow(/Untrusted renderer/);
    });

    it('reports what is actually on disk, using the same manifest names as the worker', async () => {
        const result = await handlers.get('runtime-health-scan')?.(trusted) as {
            components: Record<string, { status: string; missing?: string[]; active?: string | null }>;
            repairable: string[];
        };
        expect(result.components.beat_this.status).toBe('missing');
        expect(result.components.htdemucs.status).toBe('missing');
        expect(result.components.mnn.status).toBe('ok');
        expect(result.components.ffmpeg.status).toBe('ok');
        expect(result.components.steamAudio.status).toBe('ok');
        expect(result.components.sourceMods.status).toBe('missing');
        expect(result.components.sourceMods.missing).toEqual(['kugou']);
        expect(result.components.gpu).toMatchObject({ status: 'ok', active: 'Discrete GPU' });
        expect(result.repairable).toContain('beat_this');
        expect(result.repairable).toContain('htdemucs');
        // MNN and Steam Audio are missing in this fixture too, but neither can be downloaded here.
        expect(result.repairable).toEqual(['beat_this', 'htdemucs']);
    });

    it('only accepts a model name from the manifest as a repair target', async () => {
        const repair = handlers.get('runtime-health-repair')!;
        expect(() => repair(untrusted, 'beat_this')).toThrow(/Untrusted renderer/);
        await expect(repair(trusted, '../../secret')).rejects.toThrow(/cannot be repaired/);
    });
});
