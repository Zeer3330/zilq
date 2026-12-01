import React from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Download, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { SONG_DOWNLOAD_QUALITIES, useSongDownloadStore } from '../../stores/useSongDownloadStore';

// src/components/modal/SongDownloadDialog.tsx
// 下载入口：选音质的弹窗 + 一句错误提示。下载队列在速记簿「下载队列」页里看（原来的右下角小控件已移除）。

const SongDownloadDialog: React.FC<{ isDaylight: boolean }> = ({ isDaylight }) => {
    const { t } = useTranslation();
    const pendingSong = useSongDownloadStore(s => s.pendingSong);
    const availableQualities = useSongDownloadStore(s => s.availableQualities);
    const qualitiesError = useSongDownloadStore(s => s.qualitiesError);
    const duplicateLocal = useSongDownloadStore(s => s.duplicateLocal);
    const confirmingQuality = useSongDownloadStore(s => s.confirmingQuality);
    const downloadedQualities = useSongDownloadStore(s => s.downloadedQualities);
    const notice = useSongDownloadStore(s => s.notice);
    const batchRunning = useSongDownloadStore(s => s.batchProgress !== null);
    const closeDialog = useSongDownloadStore(s => s.closeDialog);
    const confirmOverwrite = useSongDownloadStore(s => s.confirmOverwrite);
    const cancelDuplicate = useSongDownloadStore(s => s.cancelDuplicate);
    const requestDownload = useSongDownloadStore(s => s.requestDownload);
    const clearNotice = useSongDownloadStore(s => s.clearNotice);

    const confirmingLabel = SONG_DOWNLOAD_QUALITIES.find(q => q.value === confirmingQuality)?.label ?? confirmingQuality ?? '';
    const surface = isDaylight ? 'bg-white/95 border-black/10 text-zinc-900' : 'bg-zinc-900/95 border-white/10 text-white';
    const muted = isDaylight ? 'text-zinc-500' : 'text-zinc-400';

    return (
        <>
            <AnimatePresence>
                {pendingSong && (
                    <motion.div
                        initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
                        className="fixed inset-0 z-[210] flex items-center justify-center bg-black/60 p-4"
                        onClick={closeDialog}
                    >
                        <motion.div
                            initial={{ scale: 0.94, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} exit={{ scale: 0.94, opacity: 0 }}
                            onClick={e => e.stopPropagation()}
                            className={`w-full max-w-sm rounded-2xl border p-6 shadow-2xl ${surface}`}
                        >
                            <div className="mb-1 flex items-center gap-2 text-base font-semibold">
                                <Download size={18} /> {t('downloadDialog.title')}
                            </div>
                            <div className={`mb-5 truncate text-sm ${muted}`} title={pendingSong.name}>
                                {pendingSong.name} — {pendingSong.artists.map(a => a.name).join(', ')}
                            </div>
                            {duplicateLocal && confirmingQuality ? (
                                <>
                                    <div className={`mb-3 rounded-xl border px-4 py-3 text-xs ${muted} ${isDaylight ? 'border-amber-500/30 bg-amber-500/5' : 'border-amber-400/20 bg-amber-400/10'}`}>
                                        <div className="mb-1 font-semibold text-amber-500">{t('downloadDialog.duplicateTitle')}</div>
                                        <div className="break-all">{t('downloadDialog.duplicateMessage', { name: duplicateLocal.fileName })}</div>
                                        <div className="mt-1">{t('downloadDialog.duplicateQuality', { quality: confirmingLabel })}</div>
                                    </div>
                                    <div className="flex flex-col gap-2">
                                        <button
                                            type="button"
                                            onClick={() => { void confirmOverwrite(); }}
                                            className={`rounded-xl border px-4 py-3 text-left text-sm transition-colors hover:border-current ${isDaylight ? 'border-black/10 hover:bg-black/5' : 'border-white/10 hover:bg-white/10'}`}
                                        >
                                            {t('downloadDialog.duplicateOverwrite')}
                                        </button>
                                        <button
                                            type="button" onClick={cancelDuplicate}
                                            className={`rounded-xl border px-4 py-3 text-left text-sm transition-colors ${muted} ${isDaylight ? 'border-black/10' : 'border-white/10'}`}
                                        >
                                            {t('downloadDialog.duplicateCancel')}
                                        </button>
                                    </div>
                                </>
                            ) : (
                                <>
                                    <div className="mb-2 flex items-center justify-between text-xs font-semibold tracking-wider opacity-60">
                                        <span>{t('downloadDialog.quality')}</span>
                                        {availableQualities && <span className="font-normal tracking-normal">{t('downloadDialog.measured')}</span>}
                                    </div>
                                    <div className="flex flex-col gap-2">
                                        {availableQualities === null ? (
                                            <div className={`rounded-xl border px-4 py-4 text-center text-xs ${muted} ${isDaylight ? 'border-black/10' : 'border-white/10'}`}>
                                                {t('downloadDialog.probing')}
                                            </div>
                                        ) : availableQualities.length === 0 ? (
                                            <div className={`rounded-xl border px-4 py-4 text-xs ${muted} ${isDaylight ? 'border-black/10' : 'border-white/10'}`}>
                                                {qualitiesError || t('downloadDialog.noQuality')}
                                            </div>
                                        ) : (
                                            SONG_DOWNLOAD_QUALITIES.filter(q => availableQualities.includes(q.value)).map(q => (
                                                <button
                                                    key={q.value}
                                                    type="button"
                                                    onClick={() => void requestDownload(pendingSong, q.value)}
                                                    className={`rounded-xl border px-4 py-3 text-left text-sm transition-colors hover:border-current ${isDaylight ? 'border-black/10 hover:bg-black/5' : 'border-white/10 hover:bg-white/10'}`}
                                                >
                                                    {q.label}
                                                    {downloadedQualities[q.value] && (
                                                        <span className={muted}> · {t('downloadDialog.alreadyDownloaded')}</span>
                                                    )}
                                                </button>
                                            ))
                                        )}
                                    </div>
                                </>
                            )}
                            <button
                                type="button" onClick={closeDialog}
                                className={`mt-5 w-full rounded-xl border py-2 text-sm ${muted} ${isDaylight ? 'border-black/10' : 'border-white/10'}`}
                            >{t('downloadDialog.cancel')}</button>
                        </motion.div>
                    </motion.div>
                )}
            </AnimatePresence>

            {notice && (
                // 批量面板也在右下角常驻：它开着时提示往上让一格，两块别叠在一起。
                <div className={`fixed ${batchRunning ? 'bottom-[15rem]' : 'bottom-24'} right-5 z-[205] max-w-xs rounded-xl border px-4 py-3 text-sm shadow-xl ${surface}`}>
                    <div className="flex items-start gap-3">
                        <span className="flex-1">{notice}</span>
                        <button type="button" onClick={clearNotice} aria-label={t('downloadDialog.close')}><X size={14} /></button>
                    </div>
                </div>
            )}
        </>
    );
};

export default SongDownloadDialog;
