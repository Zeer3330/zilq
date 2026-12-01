import React, { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ArrowUpDown, Disc3, FileUp, FolderOpen, Hash, ListMusic, ListPlus, Loader2, Music, NotebookPen, RefreshCw, User } from 'lucide-react';
import type { LocalLibraryGroup, LocalSong } from '../../../../types';
import type { FoliaPlaylistSummary } from '../../../../types/foliaPlaylist';
import type { GridViewCollectionDescriptor } from '../../../../components/app/home/gridViewCollectionAdapters';
import { openFoliaPlaylistDialog } from '../../../../components/folia-playlists/foliaPlaylistDialogStore';
import { useScratchpadStore } from '../../../../stores/useScratchpadStore';
import { useDebouncedFocusSync } from '../../../../hooks/useDebouncedFocusSync';
import { useHomeLayoutSettingsStore } from '../../../../stores/useHomeLayoutSettingsStore';
import type { GridMapBatchConfig } from '../directory/GridMap';
import type { LibraryDirectoryBatchController } from '../../../core/directory/directory.contract';
import type { LibraryLocalCatalogSnapshot } from '../../../core/home/home.contract';
import type {
    LibraryHomeActionsController,
    LibraryHomeCard,
    LibraryHomeListState,
    LibraryLocalDirectoryTreesResource,
} from '../../../core/home/homeModel.contract';
import { resolveFoliaHomeActions, type FoliaHomeActionId } from '../../../core/home/foliaHomeModel';
import { resolveLocalHomeActions, type LocalHomeRow } from '../../../core/home/localHomeModel';
import { useLibraryHomeFolia } from '../../../core/home/useLibraryHomeFolia';
import { useLibraryHomeLocal, useLocalDirectoryTrees, useLocalHomeBatchConfig } from '../../../core/home/useLibraryHomeLocal';
import { useLibraryHomeActions } from '../../../core/home/useLibraryHomeActions';
import { useLibraryHomeListRegistration } from '../../../core/home/useLibraryHomeSurfaceRegistration';
import {
    isZilqHomeSection,
    isZilqLocalSection,
    localRowOfZilqSection,
    useZilqHomeSectionStore,
    visibleZilqSection,
    visibleZilqSections,
    type ZilqHomeSection,
} from '../../../core/home/zilqHomeSection';
import { openSongNoteTag } from '../../../../components/song-notes/songNoteNavigation';
import { songNoteTagOfCard, useSongNoteTagCards } from '../../../../components/song-notes/useSongNoteTagCards';
import type { DesktopGrid3DAction } from './DesktopGrid3DSurface';

// src/library/suites/grid/home/useZilqGridHome.tsx
// Zilq 页的模型（与界面分开）：五个分区的选择与回落、分区各自的卡片 / 曲目、右上角动作、目录 key 与批量。
// 规则都在 core（zilqHomeSection、localHomeModel、foliaHomeModel、homeSources），这里只把输入输出接起来，
// 并把当前列表交给首页 surface 句柄。ZilqGrid3DView 只剩画。

const SECTION_ICONS: Record<ZilqHomeSection, React.ReactNode> = {
    playlists: <ListMusic size={13} />,
    tags: <Hash size={13} />,
    songs: <Music size={13} />,
    albums: <Disc3 size={13} />,
    artists: <User size={13} />,
};

const ACTION_ICONS: Record<FoliaHomeActionId | 'import-folder' | 'refresh-folders', React.ReactNode> = {
    'folia-new-playlist': <ListPlus size={13} />,
    'folia-reorder-playlists': <ArrowUpDown size={13} />,
    'folia-import-playlist': <FileUp size={13} />,
    'folia-open-scratchpad': <NotebookPen size={13} />,
    'import-folder': <FolderOpen size={13} />,
    'refresh-folders': <RefreshCw size={13} />,
};

/** 标签页签卡与卡之间的空隙（px）：歌单的两倍（用户定）。 */
const TAG_CARD_GAP = 96;

export type ZilqGridHomeModel = {
    section: ZilqHomeSection;
    onLocal: boolean;
    onTags: boolean;
    onSongs: boolean;
    tabs: DesktopGrid3DAction[];
    actions: DesktopGrid3DAction[];
    items: LibraryHomeCard[];
    title: string;
    emptyMessage: string;
    cardGap: number | undefined;
    focusedIndex: number;
    setFocusedIndex: (index: number) => void;
    batchConfig: GridMapBatchConfig | undefined;
    isEmptyLibrary: boolean;
    /** 空曲库那一块导入按钮的状态与动作。 */
    localImport: { importBusy: boolean; scanning: boolean; importingFolder: boolean; run: () => void };
    /** 「单曲」那一组（虚拟的「全部歌曲」）：磁贴按钮用它打开集合页。 */
    songsGroup?: LocalLibraryGroup;
    /** 点当前分区的一张卡（标签去「时刻」，其余打开集合）。 */
    onSelect: (index: number) => void;
    /** 「磁贴」：把一组交给集合页铺开（单曲页与墙上都走它）。 */
    openGroup: (group: LocalLibraryGroup | undefined) => void;
};

export const useZilqGridHome = ({
    playlists,
    localSongs,
    catalog,
    setActiveRow,
    focusedPlaylistIndex,
    setFocusedPlaylistIndex,
    focusedFolderIndex,
    setFocusedFolderIndex,
    focusedAlbumIndex,
    setFocusedAlbumIndex,
    focusedArtistIndex,
    setFocusedArtistIndex,
    homeActions,
    onOpenGridView,
    directoryTreesResource,
    directoryActions,
    directoryKey,
    localUnavailableReason,
    openPlaylistFilePicker,
}: {
    playlists: FoliaPlaylistSummary[];
    localSongs: LocalSong[];
    catalog: LibraryLocalCatalogSnapshot;
    setActiveRow: (row: LocalHomeRow) => void;
    focusedPlaylistIndex: number;
    setFocusedPlaylistIndex: (index: number) => void;
    focusedFolderIndex: number;
    setFocusedFolderIndex: (index: number) => void;
    focusedAlbumIndex: number;
    setFocusedAlbumIndex: (index: number) => void;
    focusedArtistIndex: number;
    setFocusedArtistIndex: (index: number) => void;
    homeActions: LibraryHomeActionsController;
    onOpenGridView?: (collection: GridViewCollectionDescriptor) => void;
    directoryTreesResource: LibraryLocalDirectoryTreesResource;
    directoryActions?: LibraryDirectoryBatchController;
    /** 首页模型算好的目录会话 key（随分区变，见 core/home/homeSources）。 */
    directoryKey: string;
    /** 本地曲库不可用（非 https 等）时的原因：三个本地分区禁用并给出原因。 */
    localUnavailableReason?: string;
    /** 打开隐藏的 .m3u / .json 文件选择框（输入框在视图里）。 */
    openPlaylistFilePicker: () => void;
}): ZilqGridHomeModel => {
    const { t } = useTranslation();
    const storedSection = useZilqHomeSectionStore(state => state.section);
    const setSection = useZilqHomeSectionStore(state => state.setSection);
    // 设置里关掉「Zilq 里的本地分区」或本地曲库不可用时，只留歌单与标签；存下的选择不动，开回来还是那一项。
    const showZilqSections = useHomeLayoutSettingsStore(state => state.showHomeTabFolia);
    const showLocalSections = useHomeLayoutSettingsStore(state => state.showHomeTabLocal);
    const localAvailable = showLocalSections && !localUnavailableReason;
    // 分区条按两个开关决定：关掉 Zilq 只剩本地三项（这一页这时只为本地留着），关掉本地只剩歌单与标签；
    // 本地只是「现在不可用」时三项仍在（禁用、带原因），点了不切。
    const section = visibleZilqSection(storedSection, showZilqSections, localAvailable);
    const sections = visibleZilqSections(showZilqSections, showLocalSections);
    const onLocal = isZilqLocalSection(section);
    // 本地三项的行号（0 单曲、1 专辑、2 歌手）：本地模型仍按行给 section，TUI 与集合页回落也认它。
    const localRow: LocalHomeRow = localRowOfZilqSection(section) ?? 0;

    const folia = useLibraryHomeFolia({ playlists, localSongs });
    const local = useLibraryHomeLocal({ localSongs, catalog, activeRow: localRow, enabled: onLocal });
    const directoryTrees = useLocalDirectoryTrees(directoryTreesResource, localSongs);
    const tagCards = useSongNoteTagCards(section === 'tags');
    const { snapshot: actionState, importBusy } = useLibraryHomeActions(homeActions);
    // 标签分区自己的焦点位置（不和别的分区混在一起）。
    const [tagIndex, setTagIndex] = useState(0);
    const [playlistIndex, setPlaylistIndex] = useDebouncedFocusSync(focusedPlaylistIndex, setFocusedPlaylistIndex);
    const [folderIndex, setFolderIndex] = useDebouncedFocusSync(focusedFolderIndex, setFocusedFolderIndex);
    const [albumIndex, setAlbumIndex] = useDebouncedFocusSync(focusedAlbumIndex, setFocusedAlbumIndex);
    const [artistIndex, setArtistIndex] = useDebouncedFocusSync(focusedArtistIndex, setFocusedArtistIndex);

    const focusBySection: Record<ZilqHomeSection, [number, (index: number) => void]> = {
        playlists: [playlistIndex, setPlaylistIndex],
        tags: [tagIndex, setTagIndex],
        songs: [folderIndex, setFolderIndex],
        albums: [albumIndex, setAlbumIndex],
        artists: [artistIndex, setArtistIndex],
    };
    const [focusedIndex, setFocusedIndex] = focusBySection[section];

    const selectSection = (next: ZilqHomeSection) => {
        setSection(next);
        const row = localRowOfZilqSection(next);
        if (row !== null) setActiveRow(row);
    };

    const runAction = (id: string) => {
        if (id === 'folia-new-playlist') openFoliaPlaylistDialog('create');
        else if (id === 'folia-reorder-playlists') openFoliaPlaylistDialog('reorder');
        else if (id === 'folia-import-playlist') openPlaylistFilePicker();
        else if (id === 'folia-open-scratchpad') useScratchpadStore.getState().setOpen(true);
        else if (id === 'import-folder') void homeActions.importFolder();
        else if (id === 'refresh-folders') void homeActions.refreshFolders();
    };

    // 标签分区只留「打开速记簿」；本地三项给导入文件夹与刷新（和原先本地页的两项一致）。
    const foliaActions = resolveFoliaHomeActions({ reorderableCount: folia.reorderableCount, importingPlaylist: actionState.importingPlaylist })
        .filter(action => section !== 'tags' || action.id === 'folia-open-scratchpad');
    const localActions = resolveLocalHomeActions(actionState);
    const sectionActions = onLocal ? localActions : foliaActions;

    const tabs: DesktopGrid3DAction[] = sections.map(entry => ({
        id: entry.key,
        label: t(entry.labelKey),
        icon: SECTION_ICONS[entry.key],
        active: entry.key === section,
        // 本地不可用时三项仍在（能看见为什么），点了不切。
        disabled: entry.family === 'local' && Boolean(localUnavailableReason),
        title: entry.family === 'local' ? localUnavailableReason : undefined,
        onClick: () => selectSection(entry.key),
    }));
    const actions: DesktopGrid3DAction[] = sectionActions.map(action => ({
        id: action.id,
        label: t(action.labelKey),
        icon: action.pending ? <Loader2 size={13} className="animate-spin" /> : ACTION_ICONS[action.id as keyof typeof ACTION_ICONS],
        disabled: action.disabled,
        onClick: () => runAction(action.id),
        title: t(action.titleKey ?? action.labelKey),
    }));

    const items = section === 'tags' ? tagCards : onLocal ? local.activeSection.cards : folia.cards;
    const isEmptyLibrary = onLocal && directoryTrees.loaded && localSongs.length === 0 && directoryTrees.trees.length === 0;
    const batchConfig: GridMapBatchConfig | undefined = useLocalHomeBatchConfig({
        controller: directoryActions,
        selectionType: onLocal ? local.batchSelectionType : null,
        trees: directoryTrees.trees,
        reloadTrees: directoryTrees.reload,
        reloadAllTrees: directoryTrees.reloadAll,
    });
    const title = section === 'tags' ? t('home.foliaSectionTags') : onLocal ? local.activeSection.label : t('home.foliaTitle');
    const emptyMessage = section === 'tags' ? t('home.foliaTagsEmpty') : onLocal ? local.activeSection.emptyMessage : t('home.foliaEmpty');

    const openGroup = (group: LocalLibraryGroup | undefined) => {
        if (group) homeActions.openLocalGroup(group, collection => onOpenGridView?.(collection));
    };

    // 首页模型交给 core 的首页 surface 句柄：五个分区、当前分区的列表与动作、导入歌单文件。
    useLibraryHomeListRegistration({
        enabled: true,
        getState: (): LibraryHomeListState => ({
            tab: 'folia',
            directoryKey,
            hiddenScope: 'local',
            sections: sections.map(entry => ({ id: entry.key, label: t(entry.labelKey), active: entry.key === section })),
            items,
            isLoading: false,
            actions: sectionActions.map(action => ({ id: action.id, label: t(action.labelKey), disabled: action.disabled })),
            batchSelectionType: onLocal ? batchConfig?.selectionType ?? null : null,
        }),
        setSection: id => {
            if (!isZilqHomeSection(id)) return false;
            selectSection(id);
            return true;
        },
        runAction: id => {
            const action = sectionActions.find(candidate => candidate.id === id);
            if (!action || action.disabled) return false;
            runAction(id);
            return true;
        },
        importPlaylistFile: async file => (await homeActions.importPlaylistFile(file)).ok,
    });

    const latest = useRef({ openGroup });
    latest.current = { openGroup };

    return {
        section,
        onLocal,
        onTags: section === 'tags',
        onSongs: section === 'songs',
        tabs,
        actions,
        items,
        title,
        emptyMessage,
        cardGap: section === 'tags' ? TAG_CARD_GAP : undefined,
        focusedIndex,
        setFocusedIndex,
        batchConfig,
        isEmptyLibrary,
        songsGroup: onLocal ? local.activeSection.groups.at(0) : undefined,
        localImport: {
            importBusy,
            scanning: Boolean(actionState.scan?.active),
            importingFolder: actionState.importingFolder,
            run: () => void homeActions.importFolder(),
        },
        onSelect: (index: number) => {
            if (section === 'tags') {
                const tagKey = songNoteTagOfCard(tagCards[index] ?? {});
                if (tagKey) openSongNoteTag(tagKey);
                return;
            }
            latest.current.openGroup(onLocal ? local.activeSection.groups[index] : folia.groups.at(index));
        },
        openGroup,
    };
};
