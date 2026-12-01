import { Download } from 'lucide-react';
import { defineCommand } from '../commandFactories';
import type { CommandPaletteCommand } from '../types';
import { useSongDownloadStore } from '../../../stores/useSongDownloadStore';

// src/components/command-palette/commands/transfersCommands.ts
// 传输命令：打开速记簿的「下载队列」、全部暂停/继续、清空已完成。字节流在主进程，命令只发状态。
// 速记簿的 store 在 execute 里惰性加载：命令面板的静态清单不该把播放/资料库那一大串依赖一起拉进来。

const downloadStore = () => useSongDownloadStore.getState();

export const transfersCommands: CommandPaletteCommand[] = [
    defineCommand({
        id: 'transfers-open',
        group: 'panel',
        title: '传输 · 打开下载队列',
        description: '打开速记簿的「下载队列」页，查看与操作所有下载',
        keywords: ['transfers', 'downloads', 'download queue', '传输', '下载', '下载队列'],
        icon: Download,
        platform: ['electron'],
        execute: () => {
            void import('../../../stores/useScratchpadStore').then(module => module.openScratchpadDownloads());
            return true;
        },
    }),
    defineCommand({
        id: 'transfers-pause-all',
        group: 'panel',
        title: '传输 · 全部暂停',
        description: '暂停所有正在下载的歌曲',
        keywords: ['pause downloads', 'transfers pause', '暂停下载', '全部暂停'],
        icon: Download,
        platform: ['electron'],
        execute: () => {
            const jobs = downloadStore().jobs;
            for (const job of Object.values(jobs)) {
                if (job.state === 'downloading') void downloadStore().pause(job.id);
            }
            return true;
        },
    }),
    defineCommand({
        id: 'transfers-resume-all',
        group: 'panel',
        title: '传输 · 全部继续',
        description: '继续所有已暂停的下载',
        keywords: ['resume downloads', 'transfers resume', '继续下载', '全部继续'],
        icon: Download,
        platform: ['electron'],
        execute: () => {
            const jobs = downloadStore().jobs;
            for (const job of Object.values(jobs)) {
                if (job.state === 'paused') void downloadStore().resume(job.id);
            }
            return true;
        },
    }),
    defineCommand({
        id: 'transfers-clear-finished',
        group: 'panel',
        title: '传输 · 清空已完成',
        description: '从列表移除已完成和失败的下载条目',
        keywords: ['clear finished downloads', 'transfers clear', '清空下载', '清除已完成'],
        icon: Download,
        platform: ['electron'],
        execute: () => {
            downloadStore().clearFinished();
            return true;
        },
    }),
];
