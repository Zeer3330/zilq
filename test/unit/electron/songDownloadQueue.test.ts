import { describe, expect, it } from 'vitest';

// 主进程下载队列的调度决策（electron/songDownload.cjs 的纯函数）。
// 不做续传，所以这里只核对「谁该开工」：按登记顺序补满并发空位，只挑排队中的任务。

// eslint-disable-next-line @typescript-eslint/no-require-imports -- 主进程 CJS 模块只有 require 入口，测试直接加载它。
const { selectRunnable } = require('../../../electron/songDownload.cjs') as {
    selectRunnable: (
        jobs: Map<string, { state: string }>,
        activeCount: number,
        maxConcurrent: number,
    ) => string[];
};

const jobsOf = (...states: string[]): Map<string, { state: string }> => new Map(
    states.map((state, index) => [`id-${index}`, { state }]),
);

describe('songDownload selectRunnable', () => {
    it('fills every free slot in registration order', () => {
        expect(selectRunnable(jobsOf('queued', 'queued', 'queued'), 0, 2)).toEqual(['id-0', 'id-1']);
    });

    it('starts nothing while the concurrency limit is full', () => {
        expect(selectRunnable(jobsOf('queued', 'queued'), 2, 2)).toEqual([]);
    });

    it('skips anything that is not queued', () => {
        expect(selectRunnable(jobsOf('downloading', 'paused', 'queued', 'error', 'queued'), 1, 3)).toEqual(['id-2', 'id-4']);
    });

    it('fills only the room that is left', () => {
        expect(selectRunnable(jobsOf('queued', 'queued', 'queued'), 1, 2)).toEqual(['id-0']);
    });

    it('treats a concurrency below one as no room', () => {
        expect(selectRunnable(jobsOf('queued'), 0, 0)).toEqual([]);
    });
});
