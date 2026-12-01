import { describe, expect, it } from 'vitest';
import { isTrashableAudioFile, trashLocalAudioFile } from '../../../electron/localFileTrash.cjs';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';

// 回收站删除只放行「绝对路径 + 音频扩展名 + 已存在的普通文件」；
// 目录、非音频文件、相对路径、不存在的路径都要拒绝，避免误删。

describe('isTrashableAudioFile', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'folia-trash-test-'));
    const audio = path.join(dir, '晴天.mp3');
    fs.writeFileSync(audio, 'x');

    it('放行绝对路径的音频文件', async () => {
        expect(await isTrashableAudioFile(audio)).toBe(true);
    });

    it('拒绝相对路径、非音频扩展名、目录和不存在的文件', async () => {
        expect(await isTrashableAudioFile('relative/song.mp3')).toBe(false);
        expect(await isTrashableAudioFile(path.join(dir, 'note.txt'))).toBe(false);
        expect(await isTrashableAudioFile(dir)).toBe(false);
        expect(await isTrashableAudioFile(path.join(dir, 'missing.mp3'))).toBe(false);
    });
});

describe('trashLocalAudioFile', () => {
    it('无效路径不调用 trashItem', async () => {
        let called = false;
        const shell = { trashItem: async () => { called = true; } };
        const result = await trashLocalAudioFile(shell, 'relative/song.mp3');
        expect(result.ok).toBe(false);
        expect(called).toBe(false);
    });

    it('有效路径调用 trashItem 并回成功', async () => {
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'folia-trash-ok-'));
        const audio = path.join(dir, 'song.flac');
        fs.writeFileSync(audio, 'x');
        let trashed: string | null = null;
        const shell = { trashItem: async (target: string) => { trashed = target; } };
        const result = await trashLocalAudioFile(shell, audio);
        expect(result.ok).toBe(true);
        expect(trashed).toBe(audio);
    });

    it('trashItem 抛错时回失败原因', async () => {
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'folia-trash-fail-'));
        const audio = path.join(dir, 'song.mp3');
        fs.writeFileSync(audio, 'x');
        const shell = { trashItem: async () => { throw new Error('locked'); } };
        const result = await trashLocalAudioFile(shell, audio);
        expect(result).toEqual({ ok: false, reason: 'trash-failed' });
    });
});
