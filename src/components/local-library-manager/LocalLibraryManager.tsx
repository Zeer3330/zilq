// src/components/local-library-manager/LocalLibraryManager.tsx
// 本地乐库管理器：一个整页的表格视图，平铺所有本地音乐，左侧分类（全部/下载/文件夹/歌手/专辑），
// 顶部搜索与来源筛选，表头排序，行内改名/移动/删除，底部批量操作。数据来自 App 传入的 localSongs。

import React, { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { FolderPlus, RefreshCw, Search, Trash2, X } from 'lucide-react';
import { List, type RowComponentProps } from 'react-window';
import { CustomSelect } from '../shared/CustomSelect';
import ThemedDialog from '../shared/ThemedDialog';
import { SheetButton } from '../shared/Sheet';
import { useThemeSettingsStore } from '../../stores/useThemeSettingsStore';
import type { LocalSong } from '../../types';
import { useLocalLibraryManager } from './useLocalLibraryManager';
import LibraryManagerRow from './LibraryManagerRow';
import type { LibrarySortKey } from './localLibraryManagerModel';

// src/components/local-library-manager/LocalLibraryManager.tsx

export type LocalLibraryManagerProps = {
    songs: readonly LocalSong[];
    onImportFolder: () => void;
    onRefresh: () => void;
};

const SORT_KEYS: LibrarySortKey[] = ['title', 'artist', 'album', 'fileName', 'addedAt', 'duration'];

// 行高要容纳展开态（标题/歌手两行 + 一行改名或移动输入），避免固定高度下编辑控件溢出盖住下一行。
const ROW_HEIGHT = 88;

type RowProps = {
    songs: readonly LocalSong[];
    selected: Set<string>;
    busy: boolean;
    onToggle: (id: string) => void;
    onRename: (song: LocalSong, name: string) => Promise<boolean>;
    onMove: (song: LocalSong, dir: string) => Promise<boolean>;
    onDelete: (song: LocalSong) => void;
};

const ListRow = ({ index, style, songs, selected, busy, onToggle, onRename, onMove, onDelete }: RowComponentProps<RowProps>) => {
    if (index >= songs.length) return null;
    const song = songs[index];
    return (
        <div style={style}>
            <LibraryManagerRow song={song} busy={busy}
                selected={selected.has(song.id)} onToggle={() => onToggle(song.id)}
                onRename={name => onRename(song, name)} onMove={dir => onMove(song, dir)}
                onDelete={() => onDelete(song)} />
        </div>
    );
};

const LocalLibraryManager: React.FC<LocalLibraryManagerProps> = ({ songs, onImportFolder, onRefresh }) => {
    const { t } = useTranslation();
    const isDaylight = useThemeSettingsStore(state => state.isDaylight);
    const labels = useMemo(() => ({
        allLabel: t('localManager.all'),
        downloadsLabel: t('localManager.downloads'),
        foldersLabel: t('localManager.folders'),
        artistsLabel: t('localManager.artists'),
        albumsLabel: t('localManager.albums'),
    }), [t]);
    const mgr = useLocalLibraryManager(songs, labels, key => t(key));
    const [deleteTarget, setDeleteTarget] = useState<LocalSong[] | null>(null);
    const [alsoDeleteFile, setAlsoDeleteFile] = useState(false);

    // 行内删除与批量删除都走同一个确认框；导入歌默认勾上「同时删磁盘」，否则重扫会把它当新文件重新导入。
    const requestDelete = (target: LocalSong[]) => {
        setDeleteTarget(target);
        setAlsoDeleteFile(target.some(song => !song.filePath || !/^[A-Za-z]:/.test(song.filePath)));
    };

    const selectedSongs = deleteTarget ?? songs.filter(song => mgr.selected.has(song.id));

    const changeSort = (key: LibrarySortKey) => {
        mgr.setQuery(prev => ({
            ...prev,
            sortKey: key,
            direction: prev.sortKey === key && prev.direction === 'asc' ? 'desc' : 'asc',
        }));
    };

    return (
        <div className="flex h-full min-h-0 flex-col" data-testid="local-library-manager">
            <header className="flex shrink-0 flex-wrap items-center gap-3 border-b border-current/10 px-5 py-4">
                <h1 className="text-lg font-medium">{t('localManager.title')}</h1>
                <div className="relative ml-auto">
                    <Search size={15} className="absolute left-2.5 top-1/2 -translate-y-1/2 opacity-50" />
                    <input
                        value={mgr.query.search}
                        onChange={e => mgr.setQuery(prev => ({ ...prev, search: e.target.value }))}
                        placeholder={t('localManager.searchHint')}
                        aria-label={t('localManager.searchHint')}
                        className="w-64 rounded-full border border-current/20 bg-transparent py-1.5 pl-8 pr-3 text-sm outline-none focus:border-current/50"
                    />
                </div>
                <button type="button" onClick={onImportFolder} className="flex items-center gap-1.5 rounded-full border border-current/20 px-3 py-1.5 text-sm hover:bg-current/10">
                    <FolderPlus size={15} />{t('localManager.importFolder')}
                </button>
                <button type="button" onClick={onRefresh} className="flex items-center gap-1.5 rounded-full border border-current/20 px-3 py-1.5 text-sm hover:bg-current/10">
                    <RefreshCw size={15} />{t('localManager.refresh')}
                </button>
            </header>

            {mgr.notice && (
                <div className={`flex shrink-0 items-center gap-2 px-5 py-2 text-sm ${mgr.notice.kind === 'error' ? 'text-red-500' : mgr.notice.kind === 'success' ? 'text-green-600' : ''}`}>
                    <span>{mgr.notice.text}</span>
                    <button type="button" onClick={() => mgr.setNotice(null)} aria-label={t('localManager.cancel')}><X size={13} /></button>
                </div>
            )}

            <div className="flex min-h-0 flex-1">
                <nav className="w-48 shrink-0 overflow-y-auto border-r border-current/10 px-2 py-3 text-sm" aria-label={t('localManager.categories')}>
                    {mgr.categories.map((item, index) => item.kind === 'heading' ? (
                        <div key={`h-${index}`} className="mt-3 px-2 py-1 text-xs font-medium uppercase opacity-50">{item.label}</div>
                    ) : (
                        <button key={item.key} type="button"
                            onClick={() => mgr.setQuery(prev => ({ ...prev, category: item.key }))}
                            className={`flex w-full items-center justify-between rounded px-2 py-1.5 text-left ${mgr.query.category === item.key ? 'bg-current/15' : 'hover:bg-current/5'}`}>
                            <span className="truncate">{item.label}</span>
                            <span className="ml-2 text-xs opacity-50">{item.count}</span>
                        </button>
                    ))}
                </nav>

                <div className="flex min-w-0 flex-1 flex-col">
                    <div className="flex shrink-0 items-center gap-3 border-b border-current/10 px-3 py-2 text-xs">
                        <button type="button" onClick={mgr.selectAll} className="rounded border border-current/20 px-2 py-1 hover:bg-current/10">
                            {mgr.selected.size === mgr.visible.length && mgr.visible.length > 0 ? t('localManager.clearSelection') : t('localManager.selectAll')}
                        </button>
                        <span className="opacity-60">{t('localManager.resultCount', { count: mgr.visible.length })}</span>
                        <div className="ml-auto">
                            <CustomSelect value={mgr.query.origin ?? ''}
                                onChange={value => mgr.setQuery(prev => ({ ...prev, origin: (value || undefined) as 'download' | 'import' | undefined }))}
                                ariaLabel={t('localManager.filterOrigin')}
                                options={[
                                    { value: '', label: t('localManager.allOrigins') },
                                    { value: 'download', label: t('localManager.originDownload') },
                                    { value: 'import', label: t('localManager.originImport') },
                                ]} />
                        </div>
                        <button type="button" disabled={mgr.selected.size === 0} onClick={() => requestDelete(songs.filter(song => mgr.selected.has(song.id)))}
                            className="flex items-center gap-1 rounded px-2 py-1 text-red-500 hover:bg-current/10 disabled:opacity-30">
                            <Trash2 size={14} />{t('localManager.deleteSelected')}
                        </button>
                    </div>

                    <div className="flex shrink-0 items-center gap-3 border-b border-current/15 px-3 py-2 text-xs font-medium opacity-70">
                        <span className="w-5" />
                        <span className="flex-1">{t('localManager.colTitle')}</span>
                        <div className="flex items-center gap-1">
                            {t('localManager.sortLabel')}
                            <CustomSelect value={mgr.query.sortKey} onChange={value => changeSort(value as LibrarySortKey)}
                                ariaLabel={t('localManager.sortLabel')}
                                options={SORT_KEYS.map(key => ({ value: key, label: t(`localManager.sort_${key}`) }))} />
                        </div>
                        <button type="button" onClick={() => mgr.setQuery(prev => ({ ...prev, direction: prev.direction === 'asc' ? 'desc' : 'asc' }))}
                            className="w-8 rounded border border-current/20 px-1 py-0.5" title={t('localManager.sortDirection')}>
                            {mgr.query.direction === 'asc' ? '↑' : '↓'}
                        </button>
                        <span className="w-16" />
                        <span className="w-12" />
                        <span className="w-24 lg:block" />
                    </div>

                    <div className="min-h-0 flex-1">
                        {mgr.visible.length > 0 ? (
                            <List<RowProps>
                                rowComponent={ListRow}
                                rowCount={mgr.visible.length}
                                rowHeight={ROW_HEIGHT}
                                // 用 song.id 作 key：搜索/排序后同一 index 换成别的歌时组件实例不复用，
                                // 行内的改名/移动局部状态不会串到下一首歌。
                                rowKey={index => mgr.visible[index]?.id ?? index}
                                rowProps={{
                                    songs: mgr.visible,
                                    selected: mgr.selected,
                                    busy: mgr.busy,
                                    onToggle: mgr.toggleSelected,
                                    onRename: mgr.rename,
                                    onMove: mgr.move,
                                    onDelete: song => requestDelete([song]),
                                }}
                            />
                        ) : (
                            <div className="px-5 py-10 text-center text-sm opacity-50">{t('localManager.empty')}</div>
                        )}
                    </div>
                </div>
            </div>

            <ThemedDialog
                isOpen={deleteTarget !== null}
                onClose={() => setDeleteTarget(null)}
                isDaylight={isDaylight}
                title={t('localManager.confirmDeleteTitle', { count: selectedSongs.length })}
                size="s"
                footer={
                    <>
                        <SheetButton onClick={() => setDeleteTarget(null)}>{t('localManager.cancel')}</SheetButton>
                        <SheetButton variant="danger" onClick={() => { void mgr.remove(selectedSongs, alsoDeleteFile).then(() => setDeleteTarget(null)); }}>
                            {t('localManager.delete')}
                        </SheetButton>
                    </>
                }
            >
                <label className="flex items-center gap-2 text-sm">
                    <input type="checkbox" checked={alsoDeleteFile} onChange={e => setAlsoDeleteFile(e.target.checked)} />
                    {t('localManager.alsoDeleteFile')}
                </label>
                {alsoDeleteFile && <p className="mt-2 text-xs text-red-500">{t('localManager.deleteFileWarning')}</p>}
            </ThemedDialog>
        </div>
    );
};

export default LocalLibraryManager;
