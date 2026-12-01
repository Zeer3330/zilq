import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Download, ListEnd, ListPlus, Pause, Play, X } from 'lucide-react';
import type { SongResult } from '../../../types';
import { useSongDownloadStore, type SongDownloadJob } from '../../../stores/useSongDownloadStore';
import { findDownloadedSongByPath } from '../../../services/downloadedSongLibrary';
import { openAddSongsToPlaylist } from '../../../stores/useAddToPlaylistStore';
import { ScratchpadBandActions } from './ScratchpadSheet';
import ScratchpadLikeButton from './ScratchpadLikeButton';
import type { ScratchpadPlayback } from './ScratchpadHost';
import './downloads.css';

// src/components/app/scratchpad/ScratchpadDownloads.tsx
// 速记簿第五页「下载队列」：主进程推来的每个下载任务一行（文件名、状态、进度、速度），
// 暂停 / 继续 / 取消就地操作；完成后换成这四颗：播放、下一首播放、加入歌单、红心——
// 歌从本地乐库按落盘路径取（本地身份、本地音频），复用速记簿其他页的播放端口与红心。
// 展开整页时信息条右端放「清空已完成」。字节流在主进程，这里只发命令、读进度。

const fmtBytes = (n: number): string => {
    if (!Number.isFinite(n) || n <= 0) return '0 B';
    const units = ['B', 'KB', 'MB', 'GB'];
    const i = Math.min(Math.floor(Math.log(n) / Math.log(1024)), units.length - 1);
    return `${(n / 1024 ** i).toFixed(i === 0 ? 0 : 1)} ${units[i]}`;
};

const STATE_KEYS: Record<SongDownloadJob['state'], string> = {
    preparing: 'scratchpad.downloadPreparing',
    queued: 'scratchpad.downloadQueued',
    downloading: 'scratchpad.downloadDownloading',
    paused: 'scratchpad.downloadPaused',
    done: 'scratchpad.downloadDone',
    error: 'scratchpad.downloadFailed',
    canceled: 'scratchpad.downloadCanceled',
};

const rowName = (targetPath: string): string => targetPath.split(/[\\/]/).pop() || targetPath;

const ScratchpadDownloads: React.FC<{ expanded: boolean; playback: ScratchpadPlayback }> = ({ expanded, playback }) => {
    const { t } = useTranslation();
    const jobs = useSongDownloadStore(s => s.jobs);
    const pause = useSongDownloadStore(s => s.pause);
    const resume = useSongDownloadStore(s => s.resume);
    const cancel = useSongDownloadStore(s => s.cancel);
    const clearFinished = useSongDownloadStore(s => s.clearFinished);
    const list = useMemo(() => Object.values(jobs), [jobs]);
    const finished = list.filter(job => job.state === 'done' || job.state === 'error' || job.state === 'canceled').length;

    // 已完成的进度没有歌名对象：按落盘路径从本地乐库取一次，缓存到这次会话里。
    const [songs, setSongs] = useState<Record<string, SongResult>>({});
    const lookedUp = useRef(new Set<string>());
    const donePaths = useMemo(
        () => list.filter(job => job.state === 'done' && job.targetPath).map(job => `${job.id}\u0000${job.targetPath}`),
        [list],
    );
    useEffect(() => {
        const timers: number[] = [];
        for (const key of donePaths) {
            if (lookedUp.current.has(key)) continue;
            const [id, path] = key.split('\u0000');
            // 主进程刚推 done 时入库可能还没写完；找不到就稍后重试几次。
            const load = (attempt: number): void => {
                void findDownloadedSongByPath(path).then(song => {
                    if (!song) {
                        if (attempt < 5) timers.push(window.setTimeout(() => load(attempt + 1), 800));
                        return;
                    }
                    lookedUp.current.add(key);
                    setSongs(current => ({ ...current, [id]: song }));
                });
            };
            load(0);
        }
        return () => { timers.forEach(id => window.clearTimeout(id)); };
    }, [donePaths]);

    if (list.length === 0) {
        return (
            <div className="scratchpad-empty">
                <Download aria-hidden="true" />
                <p>{t('scratchpad.downloadsEmpty')}</p>
            </div>
        );
    }

    return (
        <div className={`scratchpad-downloads${expanded ? ' is-expanded' : ''}`}>
            {expanded && finished > 0 && (
                <ScratchpadBandActions>
                    <button type="button" className="scratchpad-pill is-small" onClick={clearFinished}>
                        {t('scratchpad.downloadsClearFinished')}
                    </button>
                </ScratchpadBandActions>
            )}
            <div className="scratchpad-downloads-list custom-scrollbar">
                {list.map(job => {
                    const pct = job.expected > 0 ? Math.min(100, Math.round((job.received / job.expected) * 100)) : 0;
                    // 准备阶段取链在渲染层，暂停按钮对它没有意义；取消按钮对所有未完成状态都可用。
                    const canPause = job.state === 'downloading' || job.state === 'queued';
                    const canResume = job.state === 'paused' || job.state === 'error';
                    const done = job.state === 'done';
                    const song = done ? songs[job.id] : undefined;
                    return (
                        <div key={job.id} className="scratchpad-downloads-row" data-state={job.state}>
                            <div className="scratchpad-downloads-head">
                                <span className="scratchpad-downloads-name" title={job.targetPath || job.title}>{job.title || rowName(job.targetPath)}</span>
                                {canPause ? (
                                    <button type="button" className="scratchpad-downloads-action" title={t('scratchpad.downloadPause')} aria-label={t('scratchpad.downloadPause')} onClick={() => void pause(job.id)}>
                                        <Pause aria-hidden="true" />
                                    </button>
                                ) : canResume ? (
                                    <button type="button" className="scratchpad-downloads-action" title={t('scratchpad.downloadResume')} aria-label={t('scratchpad.downloadResume')} onClick={() => void resume(job.id)}>
                                        <Play aria-hidden="true" />
                                    </button>
                                ) : null}
                                {!done && (
                                    <button type="button" className="scratchpad-downloads-action" title={t('scratchpad.downloadCancel')} aria-label={t('scratchpad.downloadCancel')} onClick={() => void cancel(job.id)}>
                                        <X aria-hidden="true" />
                                    </button>
                                )}
                            </div>
                            <div className="scratchpad-downloads-meta">
                                <span>{job.state === 'error' && job.error ? job.error : t(STATE_KEYS[job.state])}</span>
                                <span>
                                    {job.expected > 0
                                        ? `${pct}% · ${fmtBytes(job.received)}/${fmtBytes(job.expected)}`
                                        : fmtBytes(job.received)}
                                    {job.state === 'downloading' && job.speed > 0 ? ` · ${fmtBytes(job.speed)}/s` : ''}
                                </span>
                            </div>
                            <div className="scratchpad-downloads-track" aria-hidden="true">
                                <span className="scratchpad-downloads-bar" style={{ width: `${pct}%` }} />
                            </div>
                            {done && song && (
                                <div className="scratchpad-downloads-actions">
                                    <button
                                        type="button" className="scratchpad-icon-button"
                                        title={t('scratchpad.play')} aria-label={t('scratchpad.play')}
                                        onClick={() => playback.playNow(song)}
                                    ><Play aria-hidden="true" /></button>
                                    <button
                                        type="button" className="scratchpad-icon-button"
                                        title={t('queue.playNext')} aria-label={t('queue.playNext')}
                                        onClick={() => playback.playNext(song)}
                                    ><ListEnd aria-hidden="true" /></button>
                                    <button
                                        type="button" className="scratchpad-icon-button"
                                        title={t('playlist.saveToPlaylist')} aria-label={t('playlist.saveToPlaylist')}
                                        onClick={() => openAddSongsToPlaylist([song])}
                                    ><ListPlus aria-hidden="true" /></button>
                                    <ScratchpadLikeButton song={song} />
                                </div>
                            )}
                        </div>
                    );
                })}
            </div>
            {!expanded && finished > 0 && (
                <button type="button" className="scratchpad-downloads-clear" onClick={clearFinished}>
                    {t('scratchpad.downloadsClearFinished')}
                </button>
            )}
        </div>
    );
};

export default ScratchpadDownloads;
