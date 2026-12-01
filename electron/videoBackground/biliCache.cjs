'use strict';

const fs = require('node:fs');
const nodePath = require('node:path');

const { downloadToFile } = require('./biliHttp.cjs');

// electron/videoBackground/biliCache.cjs
// 本地视频缓存：一首歌一个 <slug>.m4s + 一份 <slug>.json 元数据。
// 存的是 DASH 的视频轨，所以落盘的本来就是无音轨的纯视频。

/** 缓存位置：auto 用应用数据目录，其余交给系统的标准目录，custom 必须是绝对路径。 */
const SYSTEM_DIRS = { videos: 'videos', downloads: 'downloads', music: 'music' };

const slugify = (text) => String(text || '')
    .replace(/[\\/:*?"<>|]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80) || 'mv';

/** 文件名用「歌名 - 歌手--bvid」，同名的不同版本不会互相覆盖。 */
const fileStemOf = (title, artist, bvid) => {
    const base = slugify([title, artist].filter(Boolean).join(' - '));
    return `${base}--${slugify(bvid)}`;
};

/**
 * @param {{app: import('electron').App}} options
 */
const createBiliCache = ({ app }) => {
    const dirs = new Map();

    const resolveDir = (spec = {}) => {
        const mode = String(spec.mode || 'auto');
        const key = `${mode}:${spec.path || ''}`;
        const cached = dirs.get(key);
        if (cached) return cached;

        let dir;
        if (mode === 'custom') {
            const custom = String(spec.path || '').trim();
            if (!custom) throw new Error('no-custom-path');
            if (!nodePath.isAbsolute(custom)) throw new Error('path-not-absolute');
            dir = custom;
        } else if (SYSTEM_DIRS[mode]) {
            dir = nodePath.join(app.getPath(SYSTEM_DIRS[mode]), 'Folia MV');
        } else {
            dir = nodePath.join(app.getPath('userData'), 'video-background');
        }
        fs.mkdirSync(dir, { recursive: true });
        dirs.set(key, dir);
        return dir;
    };

    const readMeta = (filePath) => {
        try {
            return JSON.parse(fs.readFileSync(filePath, 'utf8'));
        } catch {
            return null;
        }
    };

    /** 扫目录里的元数据文件，跳过没有对应视频的孤儿项。 */
    const list = (spec) => {
        const dir = resolveDir(spec);
        const out = [];
        let entries = [];
        try {
            entries = fs.readdirSync(dir, { withFileTypes: true });
        } catch {
            return out;
        }
        for (const entry of entries) {
            if (!entry.isFile() || !entry.name.endsWith('.json')) continue;
            const metaPath = nodePath.join(dir, entry.name);
            const meta = readMeta(metaPath);
            if (!meta || !meta.stem) continue;
            const videoPath = nodePath.join(dir, `${meta.stem}.m4s`);
            let stat = null;
            try {
                stat = fs.statSync(videoPath);
            } catch {
                continue;
            }
            out.push({ ...meta, videoPath, bytes: stat.size, mtimeMs: stat.mtimeMs });
        }
        out.sort((a, b) => b.mtimeMs - a.mtimeMs);
        return out;
    };

    const stats = (spec) => {
        const items = list(spec);
        return {
            count: items.length,
            bytes: items.reduce((sum, item) => sum + item.bytes, 0),
            dir: resolveDir(spec),
            items: items.map((item) => ({
                bvid: item.bvid,
                title: item.title,
                artist: item.artist,
                bytes: item.bytes,
                at: item.mtimeMs,
            })),
        };
    };

    const findCached = (spec, { bvid, title, artist } = {}) => {
        const items = list(spec);
        if (bvid) {
            const byBvid = items.find((item) => item.bvid === bvid);
            if (byBvid) return byBvid;
        }
        if (title) {
            return items.find((item) => item.title === title && (!artist || item.artist === artist)) || null;
        }
        return null;
    };

    const has = (spec, bvid) => Boolean(findCached(spec, { bvid }));

    const prune = (spec, limitBytes) => {
        if (!(limitBytes > 0)) return 0;
        const items = list(spec);
        let total = items.reduce((sum, item) => sum + item.bytes, 0);
        let removed = 0;
        for (const item of [...items].reverse()) {
            if (total <= limitBytes) break;
            removeOne(spec, item);
            total -= item.bytes;
            removed += 1;
        }
        return removed;
    };

    const removeOne = (spec, item) => {
        const dir = resolveDir(spec);
        for (const filePath of [item.videoPath, nodePath.join(dir, `${item.stem}.json`)]) {
            try {
                fs.rmSync(filePath, { force: true });
            } catch {
                /* 删不掉就留着，下次 prune 再试 */
            }
        }
    };

    const remove = (spec, query) => {
        const item = findCached(spec, query);
        if (!item) return false;
        removeOne(spec, item);
        return true;
    };

    const clear = (spec) => {
        const items = list(spec);
        for (const item of items) removeOne(spec, item);
        return items.length;
    };

    /** 下载一条视频轨进缓存，写元数据；限量的淘汰交给调用方。 */
    const save = async (spec, record) => {
        const dir = resolveDir(spec);
        const stem = fileStemOf(record.title, record.artist, record.bvid);
        const videoPath = nodePath.join(dir, `${stem}.m4s`);
        const bytes = await downloadToFile(record.url, videoPath);
        const meta = {
            stem,
            bvid: record.bvid,
            title: record.title || '',
            artist: record.artist || '',
            author: record.author || '',
            cover: record.cover || '',
            durationSec: Number(record.durationSec) || 0,
            quality: record.quality || null,
            bytes,
            at: Date.now(),
        };
        fs.writeFileSync(nodePath.join(dir, `${stem}.json`), JSON.stringify(meta), 'utf8');
        return { ...meta, videoPath };
    };

    return { resolveDir, list, stats, findCached, has, prune, remove, clear, save };
};

module.exports = { createBiliCache, fileStemOf, slugify };
