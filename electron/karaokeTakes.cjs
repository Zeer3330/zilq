'use strict';

const fs = require('fs');
const path = require('path');

// electron/karaokeTakes.cjs
// 「我的作品」：列 / 删 userData/karaoke/takes 下的 take。路径永远由主进程拼，
// id 只允许 save-take 写入时那套字符，杜绝渲染层借 id 跳出作品目录。

const ID_PATTERN = /^[\w-]{1,64}$/;
const takesRootOf = (app) => path.join(app.getPath('userData'), 'karaoke', 'takes');

const validId = (id) => typeof id === 'string' && ID_PATTERN.test(id) ? id : null;

const numberOr = (value, fallback) => (Number.isFinite(value) ? value : fallback);

const readTake = async (dir, id) => {
    try {
        const meta = JSON.parse(await fs.promises.readFile(path.join(dir, 'take.json'), 'utf8'));
        const wav = await fs.promises.stat(path.join(dir, 'mix.wav')).catch(() => null);
        return {
            id,
            songTitle: typeof meta.song === 'string' ? meta.song : '',
            artist: typeof meta.artist === 'string' ? meta.artist : '',
            score: numberOr(meta.total, 0),
            bestCombo: numberOr(meta.bestCombo, 0),
            durationMs: numberOr(meta.durationMs, 0),
            savedAt: typeof meta.createdAt === 'string' ? meta.createdAt : new Date(wav?.mtimeMs ?? 0).toISOString(),
            hasWav: Boolean(wav?.isFile()),
        };
    } catch (error) {
        // 半截写入的作品（崩溃/删到一半）不出现在列表里，但也不影响别的作品。
        console.warn('[Karaoke] skip unreadable take', id, error);
        return null;
    }
};

const listKaraokeTakes = async ({ app }) => {
    const root = takesRootOf(app);
    let entries;
    try {
        entries = await fs.promises.readdir(root, { withFileTypes: true });
    } catch (error) {
        if (error?.code === 'ENOENT') return [];
        throw error;
    }
    const dirs = entries.filter(entry => entry.isDirectory() && validId(entry.name));
    const takes = await Promise.all(dirs.map(entry => readTake(path.join(root, entry.name), entry.name)));
    return takes
        .filter(Boolean)
        .sort((a, b) => new Date(b.savedAt).getTime() - new Date(a.savedAt).getTime());
};

const deleteKaraokeTake = async ({ app, id }) => {
    const safeId = validId(id);
    if (!safeId) throw new Error('Invalid karaoke take id');
    const dir = path.join(takesRootOf(app), safeId);
    await fs.promises.rm(dir, { recursive: true, force: true });
    console.info('[Karaoke] take deleted', safeId);
    return { id: safeId, deleted: true };
};


/** 读单个作品的成品字节，供「我的作品」里预览与再导出；只认固定目录里的合法 id。 */
const readKaraokeTakeWav = async ({ app, id }) => {
    const safeId = validId(id);
    if (!safeId) throw new Error('Invalid karaoke take id');
    const file = path.join(takesRootOf(app), safeId, 'mix.wav');
    const buffer = await fs.promises.readFile(file);
    // ArrayBuffer 走 IPC 结构化克隆；不能直接把 Node Buffer 发过去。
    const bytes = new Uint8Array(buffer.byteLength);
    buffer.copy(bytes);
    return bytes.buffer;
};

module.exports = { listKaraokeTakes, deleteKaraokeTake, readKaraokeTakeWav, takesRootOf, validId };
