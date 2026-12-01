import React, { useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Check, Copy, Loader2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { LocalSong } from '../../types';
import { buildDedupGroups, type DedupGroup } from '../../services/localDedup';
import { removeDuplicateLocalSongs } from './localDedupMutations';

// src/components/local-library-manager/LocalDedupDialog.tsx
// 本地乐库去重弹窗：预览重复组，每组点选保留哪一首，确认后从乐库移除其余并删文件（回收站）。
// 只在用户主动点「去重」时出现，默认不弹、不改任何数据。

interface LocalDedupDialogProps {
    open: boolean;
    songs: readonly LocalSong[];
    isDaylight: boolean;
    onClose: () => void;
    onDone: (message: string) => void;
}

const LocalDedupDialog: React.FC<LocalDedupDialogProps> = ({ open, songs, isDaylight, onClose, onDone }) => {
    const { t } = useTranslation();
    const groups = useMemo(() => (open ? buildDedupGroups(songs) : []), [open, songs]);
    const [keepIds, setKeepIds] = useState<Record<string, string>>({});
    const [busy, setBusy] = useState(false);

    const keepOf = (group: DedupGroup): string => keepIds[group.key] ?? group.keepId;
    const selectedCount = groups.reduce((total, group) => (
        total + group.songs.filter(song => song.id !== keepOf(group)).length
    ), 0);

    const confirm = async () => {
        if (busy || selectedCount === 0) return;
        setBusy(true);
        try {
            const targets = groups.flatMap(group => group.songs.filter(song => song.id !== keepOf(group)));
            const result = await removeDuplicateLocalSongs(targets);
            onDone(result.fileFailures > 0
                ? t('localMusic.dedupPartial', { count: result.removed, failed: result.fileFailures })
                : t('localMusic.dedupDone', { count: result.removed }));
            onClose();
        } finally {
            setBusy(false);
        }
    };

    const surface = isDaylight ? 'bg-white/95 border-black/10 text-zinc-900' : 'bg-zinc-900/95 border-white/10 text-white';
    const muted = isDaylight ? 'text-zinc-500' : 'text-zinc-400';
    const softBorder = isDaylight ? 'border-black/10' : 'border-white/10';

    return (
        <AnimatePresence>
            {open && (
                <motion.div
                    initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
                    className="fixed inset-0 z-[215] flex items-center justify-center bg-black/60 p-4"
                    onClick={() => { if (!busy) onClose(); }}
                >
                    <motion.div
                        initial={{ scale: 0.96, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} exit={{ scale: 0.96, opacity: 0 }}
                        onClick={event => event.stopPropagation()}
                        className={`flex max-h-[80vh] w-full max-w-2xl flex-col rounded-2xl border p-6 shadow-2xl ${surface}`}
                    >
                        <div className="mb-1 flex items-center gap-2 text-base font-semibold">
                            <Copy size={18} />{t('localMusic.dedupTitle')}
                        </div>
                        <p className={`mb-1 text-xs ${muted}`}>{t('localMusic.dedupHint')}</p>
                        <p className={`mb-3 text-xs ${muted}`}>{t('localMusic.dedupNote')}</p>

                        <div className="min-h-0 flex-1 overflow-y-auto custom-scrollbar pr-1">
                            {groups.length === 0 ? (
                                <div className={`rounded-xl border px-4 py-10 text-center text-sm ${muted} ${softBorder}`}>
                                    {t('localMusic.dedupEmpty')}
                                </div>
                            ) : (
                                <div className="space-y-3">
                                    {groups.map(group => {
                                        const keep = keepOf(group);
                                        return (
                                            <div key={group.key} className={`rounded-xl border p-3 ${softBorder}`}>
                                                <div className="mb-2 flex items-center justify-between text-sm">
                                                    <span className="min-w-0 truncate font-medium">
                                                        {group.title}<span className={`ml-2 text-xs ${muted}`}>— {group.artist}</span>
                                                    </span>
                                                    <span className={`ml-2 shrink-0 text-xs ${muted}`}>
                                                        {t('localMusic.dedupRemove', { count: group.songs.length - 1 })}
                                                    </span>
                                                </div>
                                                <div className="flex flex-wrap gap-1.5">
                                                    {group.songs.map(song => {
                                                        const isKept = song.id === keep;
                                                        return (
                                                            <button
                                                                key={song.id}
                                                                type="button"
                                                                disabled={busy}
                                                                onClick={() => setKeepIds(previous => ({ ...previous, [group.key]: song.id }))}
                                                                title={song.fileName}
                                                                className={`flex max-w-full items-center gap-1 rounded-full border px-2.5 py-1 text-xs cursor-pointer ${isKept ? 'font-semibold' : `opacity-60 hover:opacity-100 ${muted}`}`}
                                                                style={{
                                                                    borderColor: isKept
                                                                        ? 'var(--text-primary)'
                                                                        : 'color-mix(in srgb, var(--text-primary) 14%, transparent)',
                                                                    ...(isKept ? { backgroundColor: 'color-mix(in srgb, var(--text-primary) 10%, transparent)' } : {}),
                                                                }}
                                                            >
                                                                {isKept && <Check size={11} />}
                                                                <span className="max-w-[16rem] truncate">{song.fileName}</span>
                                                            </button>
                                                        );
                                                    })}
                                                </div>
                                                <div className={`mt-1.5 text-[11px] ${muted}`}>
                                                    {t('localMusic.dedupKeep')}: {group.songs.find(song => song.id === keep)?.fileName}
                                                </div>
                                            </div>
                                        );
                                    })}
                                </div>
                            )}
                        </div>

                        <div className="mt-4 flex items-center justify-between gap-3">
                            <span className={`text-xs ${muted}`}>
                                {groups.length > 0 ? t('localMusic.dedupSelected', { count: selectedCount }) : ''}
                            </span>
                            <div className="flex gap-2">
                                <button type="button" disabled={busy} onClick={onClose}
                                    className={`h-9 rounded-full border px-4 text-xs cursor-pointer ${softBorder} ${muted}`}>
                                    {t('localMusic.cancel')}
                                </button>
                                <button type="button" disabled={busy || selectedCount === 0} onClick={() => void confirm()}
                                    className="flex h-9 items-center gap-1.5 rounded-full px-4 text-xs font-semibold cursor-pointer disabled:opacity-40"
                                    style={{ backgroundColor: 'var(--text-primary)', color: 'var(--bg-color)' }}>
                                    {busy ? <Loader2 size={13} className="animate-spin" /> : <Check size={13} />}
                                    {busy ? t('localMusic.dedupDeleting') : t('localMusic.dedupConfirm')}
                                </button>
                            </div>
                        </div>
                    </motion.div>
                </motion.div>
            )}
        </AnimatePresence>
    );
};

export default LocalDedupDialog;
