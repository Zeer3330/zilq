// electron/songDownload.cjs
// 主进程歌曲下载器：字节流全程在主进程（net.fetch 读 folia-mod:// 下载路由 → fs 写盘），
// 不经过渲染层。任务进队列，同时最多跑「并发下载数」个（设置里可调）。
// 不做断点续传：每次都从 0 写 .part；暂停、取消、失败都删掉中途产物，下次重新下。
// 下载 URL 由 lxmusic 模组的 download RPC 签发（内部走 audioEgress，安全与限流都有）。

const fs = require('fs');
const fsp = fs.promises;
const path = require('path');

const PART_SUFFIX = '.part';
// 与本地乐库扫描认的两种图片格式一致（localMusicService 的 AUDIO_COVER_EXTENSIONS）。
const COVER_EXTENSIONS = { 'image/jpeg': '.jpg', 'image/png': '.png' };
const MAX_COVER_BYTES = 8 * 1024 * 1024;
const DEFAULT_MAX_CONCURRENT = 3;
const MAX_CONCURRENT_LIMIT = 8;
const DEFAULT_RETRIES = 1;
const MAX_RETRIES_LIMIT = 5;
const PROGRESS_INTERVAL_MS = 500;

const partPathOf = (targetPath) => `${targetPath}${PART_SUFFIX}`;

/** 把设置里的数字收进合法范围。 */
const clampInt = (value, min, max, fallback) => {
    const number = Number(value);
    if (!Number.isFinite(number)) return fallback;
    return Math.min(max, Math.max(min, Math.round(number)));
};

/**
 * 从队列里挑出这次能开工的任务（纯函数，便于单测）：按登记顺序，补满并发空位。
 * 只挑 queued 的，下载中 / 已暂停 / 已完成的不动。
 */
const selectRunnable = (jobs, activeCount, maxConcurrent) => {
    const room = Math.max(0, maxConcurrent - activeCount);
    if (room === 0) return [];
    const runnable = [];
    for (const [id, job] of jobs) {
        if (job.state !== 'queued') continue;
        runnable.push(id);
        if (runnable.length >= room) break;
    }
    return runnable;
};

/** 注册下载相关 IPC，返回 manager（供退出时清理）。 */
const createSongDownloadManager = ({ ipcMain, dialog, app, net, isTrusted, send, now = () => Date.now() }) => {
    /** id -> { url, targetPath, expected, received, speed, state, error, retries, controller, loopDone } */
    const jobs = new Map();
    let maxConcurrent = DEFAULT_MAX_CONCURRENT;
    let retries = DEFAULT_RETRIES;

    const publicState = (id, job) => ({
        id,
        state: job.state,
        targetPath: job.targetPath,
        received: job.received,
        expected: job.expected,
        speed: job.speed,
        error: job.error ?? null,
    });

    const emit = (id) => {
        const job = jobs.get(id);
        if (job) send('song-download-progress', publicState(id, job));
    };

    const activeCount = () => {
        let count = 0;
        for (const job of jobs.values()) if (job.state === 'downloading') count += 1;
        return count;
    };

    /** 选中的下载目录；路径由设置 store 记在渲染层，这里只负责弹对话框。 */
    const chooseDirectory = async (current) => {
        const result = await dialog.showOpenDialog({
            title: '选择下载目录（本地乐库）',
            properties: ['openDirectory', 'createDirectory'],
            defaultPath: typeof current === 'string' && current ? current : app.getPath('music'),
        });
        return { canceled: result.canceled || result.filePaths.length === 0, path: result.filePaths[0] || null };
    };

    // 中途产物：.part 只是为了避免半截文件被当成完整歌曲；失败、暂停、取消都删掉它。
    const removePartial = async (targetPath) => {
        await fsp.unlink(partPathOf(targetPath)).catch(() => {});
    };

    const run = async (id) => {
        const job = jobs.get(id);
        if (!job || job.state !== 'queued') return;
        job.state = 'downloading';
        job.received = 0;
        job.speed = 0;
        job.error = null;
        const controller = new AbortController();
        job.controller = controller;
        let finishLoop;
        job.loopDone = new Promise(resolve => { finishLoop = resolve; });
        emit(id);

        try {
            // 歌手子目录可能还不存在（按歌手归档）：下载前递归建好父目录。
            await fsp.mkdir(path.dirname(job.targetPath), { recursive: true });
            const response = await net.fetch(job.url, { signal: controller.signal });
            if (response.status !== 200) throw new Error(`download HTTP ${response.status}`);
            const total = Number(response.headers.get('content-length'));
            if (Number.isFinite(total) && total > 0) job.expected = total;

            const handle = await fsp.open(partPathOf(job.targetPath), 'w');
            let lastAt = now();
            let lastBytes = 0;
            try {
                if (response.body) {
                    for await (const chunk of response.body) {
                        if (job.state !== 'downloading') break;
                        const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
                        await handle.write(buffer);
                        job.received += buffer.length;
                        const at = now();
                        if (at - lastAt >= PROGRESS_INTERVAL_MS) {
                            job.speed = Math.round((job.received - lastBytes) / ((at - lastAt) / 1000));
                            lastAt = at;
                            lastBytes = job.received;
                            emit(id);
                        }
                    }
                }
            } finally {
                await handle.close();
            }
            // 被暂停 / 取消：中途产物不留，下次从头下。
            if (job.state !== 'downloading') {
                await removePartial(job.targetPath);
                return;
            }
            await fsp.rename(partPathOf(job.targetPath), job.targetPath);
            job.state = 'done';
            job.speed = 0;
            emit(id);
        } catch (error) {
            await removePartial(job.targetPath);
            if (job.state === 'paused' || job.state === 'canceled') return;
            // 失败自动重下几次：仍从 0 开始，不做续传。
            if (job.retries < retries && !controller.signal.aborted) {
                job.retries += 1;
                job.state = 'queued';
                job.error = null;
                emit(id);
                return;
            }
            job.state = 'error';
            job.speed = 0;
            job.error = error instanceof Error ? error.message : String(error);
            emit(id);
        } finally {
            job.controller = null;
            if (finishLoop) finishLoop();
            pump();
        }
    };

    /** 把队列补满并发空位。run 自己会在结束时再调一次。 */
    const pump = () => {
        for (const id of selectRunnable(jobs, activeCount(), maxConcurrent)) void run(id);
    };

    /** 开始一个下载；同一 id 重复调用会先停掉旧的。 */
    const start = async (id, url, targetPath) => {
        if (typeof id !== 'string' || typeof url !== 'string' || typeof targetPath !== 'string') {
            throw new TypeError('invalid download request');
        }
        if (!/^folia-mod:\/\//.test(url)) throw new Error('unsupported download url');
        if (jobs.has(id)) await cancel(id);
        jobs.set(id, {
            url,
            targetPath,
            expected: 0,
            received: 0,
            speed: 0,
            state: 'queued',
            error: null,
            retries: 0,
            controller: null,
            loopDone: null,
        });
        emit(id);
        pump();
    };

    const stopFor = async (id, nextState) => {
        const job = jobs.get(id);
        if (!job) return;
        if (job.state === 'queued') {
            job.state = nextState;
            job.speed = 0;
            emit(id);
            return;
        }
        if (job.state === 'downloading') {
            job.state = nextState;
            job.speed = 0;
            job.controller?.abort();
            // 等写循环真正停了再返回，避免紧接着重新开始时两条流同时写同一个 .part。
            await job.loopDone;
            emit(id);
        }
    };

    const pause = async (id) => stopFor(id, 'paused');

    const cancel = async (id) => {
        const job = jobs.get(id);
        if (!job) return;
        job.state = 'canceled';
        job.controller?.abort();
        if (job.loopDone) await job.loopDone;
        await removePartial(job.targetPath);
        jobs.delete(id);
        send('song-download-progress', { id, state: 'canceled', targetPath: job.targetPath, received: 0, expected: 0, speed: 0, error: null });
    };

    const resume = async (id) => {
        const job = jobs.get(id);
        if (!job) throw new Error('unknown download');
        if (job.state !== 'paused' && job.state !== 'error') return;
        job.state = 'queued';
        job.received = 0;
        job.speed = 0;
        job.error = null;
        job.retries = 0;
        emit(id);
        pump();
    };

    const configure = (config) => {
        const next = config && typeof config === 'object' ? config : {};
        maxConcurrent = clampInt(next.maxConcurrent, 1, MAX_CONCURRENT_LIMIT, maxConcurrent);
        retries = clampInt(next.retryCount, 0, MAX_RETRIES_LIMIT, retries);
        pump();
        return { maxConcurrent, retryCount: retries };
    };

    const list = () => [...jobs.entries()].map(([id, job]) => publicState(id, job));

    /**
     * 读已完成的下载产物给播放器。只认本次运行里由下载器写到 targetPath 的任务，
     * 不开放任意路径读取（下载的文件没有 File System Access 句柄，播放器只能走这条）。
     */
    const readFile = async (targetPath) => {
        if (typeof targetPath !== 'string') throw new Error('invalid download path');
        const job = [...jobs.values()].find(entry => entry.targetPath === targetPath && entry.state === 'done');
        if (!job) throw new Error('unknown downloaded file');
        return fsp.readFile(job.targetPath);
    };

    /**
     * 把封面写到音频旁边（<音频同名>.jpg/.png），本地乐库重新扫到这个文件夹时靠它认封面。
     * 只认本次运行里下载完成的文件；封面走主进程的网络栈，字节不经过渲染层。
     * 返回写下的路径，格式不认识或取不到时回 null（入库的封面资产不受影响）。
     */
    const saveCoverBeside = async (targetPath, coverUrl) => {
        if (typeof targetPath !== 'string') throw new Error('invalid download path');
        const job = [...jobs.values()].find(entry => entry.targetPath === targetPath && entry.state === 'done');
        if (!job) throw new Error('unknown downloaded file');
        if (typeof coverUrl !== 'string' || !/^https?:\/\//i.test(coverUrl)) return null;
        const response = await net.fetch(coverUrl);
        if (!response.ok) throw new Error(`cover request failed: ${response.status}`);
        const mimeType = (response.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
        const extension = COVER_EXTENSIONS[mimeType];
        if (!extension) return null;
        const data = Buffer.from(await response.arrayBuffer());
        if (data.length === 0 || data.length > MAX_COVER_BYTES) return null;
        const coverPath = path.join(
            path.dirname(job.targetPath),
            `${path.basename(job.targetPath, path.extname(job.targetPath))}${extension}`,
        );
        await fsp.writeFile(coverPath, data);
        return coverPath;
    };

    /** 退出时停掉所有正在写的流（.part 留着也无害，下次下载会覆盖）。 */
    const shutdown = () => {
        for (const job of jobs.values()) job.controller?.abort();
    };

    ipcMain.handle('song-download-choose-directory', async (event, current) => {
        if (!isTrusted(event)) throw new Error('untrusted');
        return chooseDirectory(current);
    });
    ipcMain.handle('song-download-start', async (event, id, url, targetPath) => {
        if (!isTrusted(event)) throw new Error('untrusted');
        return start(id, url, targetPath);
    });
    ipcMain.handle('song-download-pause', async (event, id) => {
        if (!isTrusted(event)) throw new Error('untrusted');
        return pause(id);
    });
    ipcMain.handle('song-download-resume', async (event, id) => {
        if (!isTrusted(event)) throw new Error('untrusted');
        return resume(id);
    });
    ipcMain.handle('song-download-cancel', async (event, id) => {
        if (!isTrusted(event)) throw new Error('untrusted');
        return cancel(id);
    });
    ipcMain.handle('song-download-config', async (event, config) => {
        if (!isTrusted(event)) throw new Error('untrusted');
        return configure(config);
    });
    ipcMain.handle('song-download-read-file', async (event, targetPath) => {
        if (!isTrusted(event)) throw new Error('untrusted');
        return readFile(targetPath);
    });
    ipcMain.handle('song-download-list', async (event) => {
        if (!isTrusted(event)) throw new Error('untrusted');
        return list();
    });
    ipcMain.handle('song-download-save-cover', async (event, targetPath, coverUrl) => {
        if (!isTrusted(event)) throw new Error('untrusted');
        return saveCoverBeside(targetPath, coverUrl);
    });

    return { start, pause, resume, cancel, list, configure, readFile, saveCoverBeside, shutdown };
};

module.exports = { createSongDownloadManager, selectRunnable, PART_SUFFIX, DEFAULT_MAX_CONCURRENT, DEFAULT_RETRIES };
