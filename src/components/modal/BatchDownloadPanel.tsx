import React from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Download, Loader2, Pause, Play, Square } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useSongDownloadStore } from '../../stores/useSongDownloadStore';

// src/components/modal/BatchDownloadPanel.tsx
// 批量下载跑着时的常驻面板：整批要跑很久（探测、排队、逐首下载），所以不跟普通提示一样自己消失，
// 一直挂在右下角报进度，并能暂停 / 继续 / 停止这一批。整批结束（或停止）后换成结果弹窗。

export const BatchDownloadPanel: React.FC<{ isDaylight: boolean }> = ({ isDaylight }) => {
    const { t } = useTranslation();
    const progress = useSongDownloadStore(state => state.batchProgress);
    const pauseBatch = useSongDownloadStore(state => state.pauseBatch);
    const resumeBatch = useSongDownloadStore(state => state.resumeBatch);
    const stopBatch = useSongDownloadStore(state => state.stopBatch);

    const surface = isDaylight ? 'bg-white/95 border-black/10 text-zinc-900' : 'bg-zinc-900/95 border-white/10 text-white';
    const muted = isDaylight ? 'text-zinc-500' : 'text-zinc-400';
    // 准备阶段按「过完准备的歌」算进度，之后按「入队的任务」算：两个阶段的基数不一样。
    const percent = progress
        ? progress.preparing
            ? (progress.requested > 0 ? progress.prepared / progress.requested : 0)
            : (progress.queued > 0 ? progress.settled / progress.queued : 0)
        : 0;

    return (
        <AnimatePresence>
            {progress && (
                <motion.div
                    initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 12 }}
                    data-batch-download-panel
                    className={`fixed bottom-24 right-5 z-[206] w-80 max-w-[calc(100vw-2.5rem)] rounded-xl border px-4 py-3 shadow-xl backdrop-blur ${surface}`}
                >
                    <div className="flex items-center gap-2 text-sm font-semibold">
                        <Download size={14} />
                        <span className="flex-1 truncate">{t('localMusic.batchPanelTitle')}</span>
                        {progress.paused
                            ? <span className={`rounded-full border px-1.5 py-0.5 text-[10px] ${muted} ${isDaylight ? 'border-black/10' : 'border-white/10'}`}>{t('localMusic.batchPanelPaused')}</span>
                            : <Loader2 size={13} className="animate-spin opacity-60" />}
                    </div>
                    <div className={`mt-1 text-[11px] tabular-nums ${muted}`}>
                        {progress.preparing
                            ? t('localMusic.batchPanelPreparing', { prepared: progress.prepared, requested: progress.requested })
                            : t('localMusic.batchPanelDownloading', { queued: progress.queued, settled: progress.settled })}
                    </div>
                    <div className={`mt-2 h-1 overflow-hidden rounded-full ${isDaylight ? 'bg-black/10' : 'bg-white/15'}`}>
                        <div
                            className="h-full rounded-full bg-current transition-[width] duration-300"
                            style={{ width: `${Math.min(100, Math.max(0, Math.round(percent * 100)))}%` }}
                        />
                    </div>
                    <div className="mt-3 flex gap-2">
                        <button
                            type="button"
                            onClick={() => { void (progress.paused ? resumeBatch() : pauseBatch()); }}
                            data-batch-download-toggle
                            className={`h-7 flex-1 rounded-md border text-[11px] flex items-center justify-center gap-1 transition-colors ${isDaylight ? 'border-black/10 hover:bg-black/5' : 'border-white/10 hover:bg-white/10'}`}
                        >
                            {progress.paused ? <Play size={11} /> : <Pause size={11} />}
                            {progress.paused ? t('localMusic.batchResume') : t('localMusic.batchPause')}
                        </button>
                        <button
                            type="button"
                            onClick={() => { void stopBatch(); }}
                            data-batch-download-stop
                            className={`h-7 flex-1 rounded-md border text-[11px] flex items-center justify-center gap-1 transition-colors ${isDaylight ? 'border-red-500/25 text-red-600 hover:bg-red-500/10' : 'border-red-400/25 text-red-400 hover:bg-red-500/10'}`}
                        >
                            <Square size={10} fill="currentColor" />
                            {t('localMusic.batchStop')}
                        </button>
                    </div>
                </motion.div>
            )}
        </AnimatePresence>
    );
};

export default BatchDownloadPanel;
