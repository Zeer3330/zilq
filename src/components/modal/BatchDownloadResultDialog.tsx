import React from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Download } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useSongDownloadStore, type BatchDownloadOutcome } from '../../stores/useSongDownloadStore';

// src/components/modal/BatchDownloadResultDialog.tsx
// 批量下载的总结：一批跑完（入队的歌都下完或失败）之后弹一次，把没下的歌逐条说明——
// 本地已有的、找不到下载来源的、各档都取不到链的，和入队后下载失败的、被取消的。
// 批量本身由曲目侧栏的「批量 · 下载」发起，这里只报结果。

const OUTCOME_TEXT: Record<BatchDownloadOutcome, string> = {
    'already-downloaded': 'localMusic.batchOutcomeAlreadyDownloaded',
    'no-source': 'localMusic.batchOutcomeNoSource',
    'no-quality': 'localMusic.batchOutcomeNoQuality',
    'unsupported': 'localMusic.batchOutcomeUnsupported',
    'download-failed': 'localMusic.batchOutcomeDownloadFailed',
    canceled: 'localMusic.batchOutcomeCanceled',
};

export const BatchDownloadResultDialog: React.FC<{ isDaylight: boolean }> = ({ isDaylight }) => {
    const { t } = useTranslation();
    const result = useSongDownloadStore(state => state.batchResult);
    const closeResult = useSongDownloadStore(state => state.closeBatchResult);

    const surface = isDaylight ? 'bg-white/95 border-black/10 text-zinc-900' : 'bg-zinc-900/95 border-white/10 text-white';
    const muted = isDaylight ? 'text-zinc-500' : 'text-zinc-400';

    return (
        <AnimatePresence>
            {result && (
                <motion.div
                    initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
                    className="fixed inset-0 z-[211] flex items-center justify-center bg-black/60 p-4"
                    onClick={closeResult}
                >
                    <motion.div
                        initial={{ scale: 0.94, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} exit={{ scale: 0.94, opacity: 0 }}
                        onClick={event => event.stopPropagation()}
                        className={`w-full max-w-md rounded-2xl border p-6 shadow-2xl ${surface}`}
                    >
                        <div className="mb-1 flex items-center gap-2 text-base font-semibold">
                            <Download size={18} /> {t('localMusic.batchDownloadResultTitle')}
                        </div>
                        <div className={`text-sm ${muted}`}>
                            {result.stopped
                                ? t('localMusic.batchDownloadResultSummaryStopped', {
                                    requested: result.requested,
                                    downloaded: result.downloaded,
                                    remaining: Math.max(0, result.requested - result.downloaded),
                                })
                                : t('localMusic.batchDownloadResultSummary', {
                                    requested: result.requested,
                                    downloaded: result.downloaded,
                                    failed: result.entries.length,
                                })}
                        </div>
                        {result.entries.length > 0 && (
                            <div
                                className="mt-4 flex max-h-64 flex-col gap-1.5 overflow-y-auto overscroll-contain pr-1"
                                data-batch-download-results
                            >
                                {result.entries.map((entry, index) => (
                                    <div key={`${entry.title}-${index}`} className="flex items-baseline justify-between gap-3 text-xs">
                                        <span className="min-w-0 truncate" title={entry.title}>{entry.title}</span>
                                        <span className={`shrink-0 ${muted}`}>{t(OUTCOME_TEXT[entry.outcome])}</span>
                                    </div>
                                ))}
                            </div>
                        )}
                        <button
                            type="button"
                            onClick={closeResult}
                            className={`mt-5 w-full rounded-xl border py-2 text-sm ${muted} ${isDaylight ? 'border-black/10' : 'border-white/10'}`}
                        >
                            {t('downloadDialog.close')}
                        </button>
                    </motion.div>
                </motion.div>
            )}
        </AnimatePresence>
    );
};

export default BatchDownloadResultDialog;
