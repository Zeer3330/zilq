// src/components/local-library-manager/LibraryManagerRow.tsx
// 管理器表格的一行：勾选、标题/歌手/专辑、文件名、入库来源、时长、行内操作（改名/移动/删除）。
// 只负责展示与把意图交给回调，不做数据变更。

import React, { useState } from 'react';
import { Check, FolderInput, Pencil, Trash2, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { LocalSong } from '../../types';

// src/components/local-library-manager/LibraryManagerRow.tsx

const formatDuration = (ms: number): string => {
    const seconds = Math.max(0, Math.round(ms / 1000));
    return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
};

export type LibraryManagerRowProps = {
    song: LocalSong;
    selected: boolean;
    onToggle: () => void;
    onRename: (name: string) => Promise<boolean>;
    onMove: (dir: string) => Promise<boolean>;
    onDelete: () => void;
    busy: boolean;
};

const LibraryManagerRow: React.FC<LibraryManagerRowProps> = ({
    song, selected, onToggle, onRename, onMove, onDelete, busy,
}) => {
    const { t } = useTranslation();
    const [editing, setEditing] = useState(false);
    const [name, setName] = useState(song.fileName);
    const [moving, setMoving] = useState(false);
    // moveLocalSongFile 的 targetDir 要求相对导入根目录（不含根名），而 folderName 含根名。
    const [dir, setDir] = useState(() => {
        const parts = (song.folderName || '').split('/').filter(Boolean);
        return parts.length > 1 ? parts.slice(1).join('/') : '';
    });

    const artist = song.onlineMetadata?.artists.map(a => a.name).join('、')
        || song.importedMetadata.artistNames.join('、') || '—';
    const album = song.onlineMetadata?.album?.name || song.importedMetadata.albumName || '—';

    const submitRename = async () => {
        if (!name.trim() || name === song.fileName) { setEditing(false); return; }
        const ok = await onRename(name);
        if (ok) setEditing(false);
        else setName(song.fileName);
    };

    const submitMove = async () => {
        const ok = await onMove(dir);
        if (ok) setMoving(false);
    };

    return (
        <div className="flex h-full items-center gap-3 border-b border-current/10 px-3 py-2 text-sm" data-testid="local-manager-row">
            <button type="button" onClick={onToggle} aria-label={t('localManager.select')}
                className={`flex h-5 w-5 shrink-0 items-center justify-center rounded border ${selected ? 'border-current bg-current/15' : 'border-current/30'}`}>
                {selected && <Check size={13} />}
            </button>
            <div className="min-w-0 flex-1">
                {editing ? (
                    <div className="flex items-center gap-1">
                        <input value={name} onChange={e => setName(e.target.value)} disabled={busy} autoFocus
                            className="min-w-0 flex-1 border-b border-current/40 bg-transparent outline-none" />
                        <button type="button" onClick={() => void submitRename()} disabled={busy} aria-label={t('localManager.save')}><Check size={14} /></button>
                        <button type="button" onClick={() => { setEditing(false); setName(song.fileName); }} aria-label={t('localManager.cancel')}><X size={14} /></button>
                    </div>
                ) : (
                    <div className="truncate" title={song.fileName}>{song.title || song.fileName}</div>
                )}
                <div className="truncate text-xs opacity-60">{artist} · {album}</div>
                {moving && (
                    <div className="mt-1 flex items-center gap-1">
                        <input value={dir} onChange={e => setDir(e.target.value)} disabled={busy} placeholder={t('localManager.moveHint')}
                            className="min-w-0 flex-1 border-b border-current/40 bg-transparent text-xs outline-none" />
                        <button type="button" onClick={() => void submitMove()} disabled={busy} aria-label={t('localManager.save')}><Check size={14} /></button>
                        <button type="button" onClick={() => setMoving(false)} aria-label={t('localManager.cancel')}><X size={14} /></button>
                    </div>
                )}
            </div>
            <div className="hidden w-48 truncate text-xs opacity-70 lg:block" title={song.filePath}>{song.fileName}</div>
            <div className="w-16 shrink-0 text-xs opacity-60">{song.libraryOrigin === 'download' ? t('localManager.originDownload') : t('localManager.originImport')}</div>
            <div className="w-12 shrink-0 text-right font-mono text-xs opacity-60">{formatDuration(song.duration)}</div>
            <div className="flex shrink-0 items-center gap-1">
                <button type="button" disabled={busy} onClick={() => setEditing(true)} title={t('localManager.rename')} aria-label={t('localManager.rename')} className="rounded p-1.5 hover:bg-current/10 disabled:opacity-30"><Pencil size={14} /></button>
                <button type="button" disabled={busy} onClick={() => setMoving(true)} title={t('localManager.move')} aria-label={t('localManager.move')} className="rounded p-1.5 hover:bg-current/10 disabled:opacity-30"><FolderInput size={14} /></button>
                <button type="button" disabled={busy} onClick={onDelete} title={t('localManager.delete')} aria-label={t('localManager.delete')} className="rounded p-1.5 text-red-500 hover:bg-current/10 disabled:opacity-30"><Trash2 size={14} /></button>
            </div>
        </div>
    );
};

export default LibraryManagerRow;
