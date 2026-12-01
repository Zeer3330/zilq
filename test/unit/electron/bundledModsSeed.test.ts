import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// test/unit/electron/bundledModsSeed.test.ts
// 安装包里的社区模组播种：已有的同 id 不覆盖，指纹变了补新的，社区开关只在首次播种时写。

const require = createRequire(import.meta.url);
const { createBundledModsSeeder, fingerprintOf } = require('../../../electron/modSystem/bundledModsSeed.cjs');

let root: string;
let source: string;
let target: string;
let data: Map<string, unknown>;

const putMod = (dir: string, id: string, body = '{}') => {
    mkdirSync(path.join(dir, id), { recursive: true });
    writeFileSync(path.join(dir, id, 'mod.json'), body);
};

const makeStore = () => ({
    get: (key: string) => data.get(key),
    set: (key: string, value: unknown) => { data.set(key, value); },
});

const seeder = () => createBundledModsSeeder({
    app: { isPackaged: true },
    store: makeStore(),
    sourceDir: source,
    targetDir: target,
    stampKey: 'BUNDLED_MODS_SEED',
    communityKey: 'MOD_COMMUNITY_ENABLED',
});

beforeAll(() => {
    root = mkdtempSync(path.join(tmpdir(), 'folia-bundled-mods-'));
    source = path.join(root, 'resources');
    target = path.join(root, 'userData', 'mods');
    mkdirSync(source);
    putMod(source, 'ai-eq', '{"id":"ai-eq"}');
    putMod(source, 'heartbeat-mode', '{"id":"heartbeat-mode"}');
    mkdirSync(path.join(source, '.staging'), { recursive: true });
    writeFileSync(path.join(source, '.staging', 'x'), 'ignored');
    data = new Map();
});

afterAll(() => rmSync(root, { recursive: true, force: true }));

describe('bundled mods seed', () => {
    it('fingerprints the directory names, ignoring the loader\'s dot folders', () => {
        const withDot = fingerprintOf(source);
        rmSync(path.join(source, '.staging'), { recursive: true, force: true });
        expect(fingerprintOf(source)).toBe(withDot);
        mkdirSync(path.join(source, '.staging'), { recursive: true });
        writeFileSync(path.join(source, '.staging', 'x'), 'ignored');
        putMod(source, 'fingerprint-probe');
        expect(fingerprintOf(source)).not.toBe(withDot);
        rmSync(path.join(source, 'fingerprint-probe'), { recursive: true, force: true });
    });

    it('copies mods once and turns the community switch on with the first seed', () => {
        const result = seeder().seed();
        expect(result).toMatchObject({ seeded: 2, firstSeed: true });
        expect(existsSync(path.join(target, 'ai-eq', 'mod.json'))).toBe(true);
        expect(existsSync(path.join(target, '.staging'))).toBe(false);
        expect(data.get('MOD_COMMUNITY_ENABLED')).toBe(true);
        expect(data.get('BUNDLED_MODS_SEED')).toBe(fingerprintOf(source));
    });

    it('is a no-op on the next start', () => {
        expect(seeder().seed()).toEqual({ seeded: 0, reason: 'already' });
    });

    it('restores a hand-disabled ".id.disabled" folder under its manifest id', () => {
        mkdirSync(path.join(source, '.bili-mv-window.disabled'), { recursive: true });
        writeFileSync(path.join(source, '.bili-mv-window.disabled', 'mod.json'), '{"id":"bili-mv-window"}');
        data.clear();
        const result = seeder().seed();
        expect(result.seeded).toBe(1);
        expect(existsSync(path.join(target, 'bili-mv-window', 'mod.json'))).toBe(true);
        expect(existsSync(path.join(target, '.bili-mv-window.disabled'))).toBe(false);
        expect(data.get('MOD_COMMUNITY_ENABLED')).toBe(true);
    });

    it('never overwrites a mod the user changed, and leaves a switch they turned off alone', () => {
        writeFileSync(path.join(target, 'ai-eq', 'mod.json'), '{"id":"ai-eq","custom":true}');
        data.set('MOD_COMMUNITY_ENABLED', false);
        // 指纹变了就会补新的（像版本升级加模组），但 stamp 还在，所以不算首次播种。
        putMod(source, 'new-mod', '{"id":"new-mod"}');
        const result = seeder().seed();
        expect(result).toMatchObject({ seeded: 1, firstSeed: false });
        expect(readFileSync(path.join(target, 'ai-eq', 'mod.json'), 'utf8')).toContain('custom');
        expect(existsSync(path.join(target, 'new-mod', 'mod.json'))).toBe(true);
        expect(data.get('MOD_COMMUNITY_ENABLED')).toBe(false);
    });
});
