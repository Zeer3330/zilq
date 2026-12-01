import React, { useCallback, useMemo, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { ArrowUpDown, FileMusic, FolderPlus, ListPlus, NotebookPen, RefreshCw, type LucideIcon } from 'lucide-react';
import type { LocalLibraryGroup, LocalSong } from '../../../types';
import type { FoliaPlaylistSummary } from '../../../types/foliaPlaylist';
import { openFoliaPlaylistDialog } from '../../../components/folia-playlists/foliaPlaylistDialogStore';
import { useScratchpadStore } from '../../../stores/useScratchpadStore';
import { openSongNoteTag } from '../../../components/song-notes/songNoteNavigation';
import { songNoteTagOfCard, useSongNoteTagCards } from '../../../components/song-notes/useSongNoteTagCards';
import type { LibraryDirectoryBatchController, LibraryHiddenScope } from '../../core/directory/directory.contract';
import type { LibraryLocalCatalogSnapshot } from '../../core/home/home.contract';
import type { LibraryHomeCard } from '../../core/home/homeModel.contract';
import type { LibraryCollectionDescriptor } from '../../core/collection/collection.contract';
import type { LibraryHomeActionsController, LibraryHomeListState, LibraryLocalDirectoryTreesResource } from '../../core/home/homeModel.contract';
import type { LibraryDeclaredActions, LibraryHomeActionId } from '../../core/suite/suite.contract';
import { resolveFoliaHomeActions, type FoliaHomeActionId } from '../../core/home/foliaHomeModel';
import { resolveLocalHomeActions, localBatchSelectionType } from '../../core/home/localHomeModel';
import { useLibraryHomeFolia } from '../../core/home/useLibraryHomeFolia';
import { useLibraryHomeLocal, useLocalDirectoryTrees, useLocalHomeBatchConfig } from '../../core/home/useLibraryHomeLocal';
import { useLibraryHomeActions } from '../../core/home/useLibraryHomeActions';
import { useLibraryHomeListRegistration } from '../../core/home/useLibraryHomeSurfaceRegistration';
import {
    isZilqHomeSection,
    isZilqLocalSection,
    localRowOfZilqSection,
    useZilqHomeSectionStore,
    visibleZilqSection,
    visibleZilqSections,
    type ZilqHomeSection,
} from '../../core/home/zilqHomeSection';
import { useHomeLayoutSettingsStore } from '../../../stores/useHomeLayoutSettingsStore';
import { localWallHint } from './bravaisEmptyWallHint';
import type { BravaisSeamMenuItem } from './bravaisSeamModels';
import type { BravaisHomeSection } from './bravaisHomeModels';
import type { BravaisHomeChrome } from './useBravaisHomeChrome';
import BravaisHomeDirectory from './BravaisHomeDirectory';
import { quickPriority } from './bravaisSeamQuickCells';

// src/library/suites/bravais/BravaisHomeZilq.tsx
// 首页 Zilq 组的墙，五个二级分区（core/home/zilqHomeSection，网格与 Bravais 共用一个选择）：
// - 歌单：聚合歌单（「我喜欢的音乐」在最前，缝里有它的直达入口），点开进集合层。缝的工具格：新建歌单、调整歌单顺序、
//   导入歌单文件、打开速记簿（放不下的进「⋯」）；两个对话框由 FoliaPlaylistDialogsHost 画。
// - 标签：速记簿「时刻」里打的标签，一个标签一张卡，点开去「时刻」。一直是有限墙（不循环重复），卡与卡之间的空隙更宽。
// - 单曲 / 专辑 / 歌手：本地曲库的墙（原「本地」页）。单曲那一行只有虚拟的「全部歌曲」一张卡，点开是整张曲目集合页；
//   专辑、歌手带目录批量（缝里的 ▤ 面板）。导入文件夹、刷新在工具格里直接成格。
// 层的 key 都是 `home:folia`（换分区整面翻牌，不换层）。

const ACTION_ICONS: Record<FoliaHomeActionId | 'import-folder' | 'refresh-folders', LucideIcon> = {
    'folia-new-playlist': ListPlus,
    'folia-reorder-playlists': ArrowUpDown,
    'folia-import-playlist': FileMusic,
    'folia-open-scratchpad': NotebookPen,
    'import-folder': FolderPlus,
    'refresh-folders': RefreshCw,
};

const LOCAL_ACTION_IDS: Record<string, LibraryHomeActionId> = {
    'import-folder': 'home-import-folder',
    'refresh-folders': 'home-refresh-folders',
};

const NO_CARDS: LibraryHomeCard[] = [];

export const BravaisHomeZilq: React.FC<{
    chrome: BravaisHomeChrome;
    directoryKey: string;
    hiddenScope: LibraryHiddenScope;
    declaredActions: LibraryDeclaredActions;
    isInteractive: boolean;
    homeActions: LibraryHomeActionsController;
    onOpenGridView: (collection: LibraryCollectionDescriptor) => void;
    meta: string;
    playlists: FoliaPlaylistSummary[];
    localSongs: LocalSong[];
    catalog: LibraryLocalCatalogSnapshot;
    /** 分区落到本地三项时，同步写回应用的本地导航状态（TUI 与集合页回落用）。 */
    setActiveRow: (row: 0 | 1 | 2) => void;
    treesResource: LibraryLocalDirectoryTreesResource;
    directoryActions?: LibraryDirectoryBatchController;
    /** 本地曲库不可用（非 https 等）时的原因：三个本地分区禁用并给出原因。 */
    localUnavailableReason?: string;
}> = ({ meta, playlists, localSongs, catalog, setActiveRow, treesResource, directoryActions, homeActions, onOpenGridView, localUnavailableReason, ...common }) => {
    const { t } = useTranslation();
    const playlistFileInputRef = useRef<HTMLInputElement>(null);
    const storedSection = useZilqHomeSectionStore(state => state.section);
    const setSection = useZilqHomeSectionStore(state => state.setSection);
    const showZilqSections = useHomeLayoutSettingsStore(state => state.showHomeTabFolia);
    const showLocalSections = useHomeLayoutSettingsStore(state => state.showHomeTabLocal);
    const localEnabled = showLocalSections && !localUnavailableReason;
    const section = visibleZilqSection(storedSection, showZilqSections, localEnabled);
    // 分区条按两个开关决定：关掉 Zilq 只剩本地三项，关掉本地只剩歌单与标签；
    // 本地只是「现在不可用」时三项仍在（禁用、带原因），点了不切。
    const sectionsVisible = visibleZilqSections(showZilqSections, showLocalSections);
    const onLocal = isZilqLocalSection(section);
    const onTags = section === 'tags';
    const localRow = localRowOfZilqSection(section) ?? 0;

    const folia = useLibraryHomeFolia({ playlists, localSongs });
    const local = useLibraryHomeLocal({ localSongs, catalog, activeRow: localRow, enabled: onLocal });
    const directoryTrees = useLocalDirectoryTrees(treesResource, localSongs);
    const tagCards = useSongNoteTagCards(onTags);
    const { snapshot: actionState } = useLibraryHomeActions(homeActions);

    const canImportPlaylist = common.declaredActions.actions.includes('home-import-playlist');
    const foliaActions = resolveFoliaHomeActions({ reorderableCount: folia.reorderableCount, importingPlaylist: actionState.importingPlaylist })
        .filter(action => action.id !== 'folia-import-playlist' || canImportPlaylist)
        .filter(action => !onTags || action.id === 'folia-open-scratchpad');
    const localActions = resolveLocalHomeActions(actionState)
        .filter(action => common.declaredActions.actions.includes(LOCAL_ACTION_IDS[action.id]));
    const sectionActions = onLocal ? localActions : foliaActions;

    const runAction = (id: string) => {
        if (id === 'folia-new-playlist') openFoliaPlaylistDialog('create');
        else if (id === 'folia-reorder-playlists') openFoliaPlaylistDialog('reorder');
        else if (id === 'folia-import-playlist') playlistFileInputRef.current?.click();
        else if (id === 'folia-open-scratchpad') useScratchpadStore.getState().setOpen(true);
        else if (id === 'import-folder') void homeActions.importFolder();
        else if (id === 'refresh-folders') void homeActions.refreshFolders();
    };
    const runActionRef = useRef(runAction);
    runActionRef.current = runAction;

    const selectSection = useCallback((key: ZilqHomeSection) => {
        setSection(key);
        const row = localRowOfZilqSection(key);
        if (row !== null) setActiveRow(row);
    }, [setActiveRow, setSection]);
    const sections = useMemo<BravaisHomeSection[]>(() => sectionsVisible.map(entry => ({
        key: entry.key,
        label: t(entry.labelKey),
        active: entry.key === section,
        ...(entry.family === 'local' && localUnavailableReason
            ? { disabled: true, title: localUnavailableReason }
            : {}),
    })), [localUnavailableReason, section, sectionsVisible, t]);
    const onSelectSection = useMemo(() => (key: string) => {
        if (!isZilqHomeSection(key)) return;
        const target = sectionsVisible.find(entry => entry.key === key);
        if (!target || (target.family === 'local' && localUnavailableReason)) return;
        selectSection(key);
    }, [localUnavailableReason, sectionsVisible, selectSection]);

    const items = onTags ? tagCards : onLocal ? local.activeSection.cards : folia.cards;
    const batchConfig = useLocalHomeBatchConfig({
        controller: directoryActions,
        selectionType: onLocal ? local.batchSelectionType : null,
        trees: directoryTrees.trees,
        reloadTrees: directoryTrees.reload,
        reloadAllTrees: directoryTrees.reloadAll,
    });
    const isEmptyLibrary = onLocal && directoryTrees.loaded && localSongs.length === 0 && directoryTrees.trees.length === 0;
    const wallHint = useMemo(() => (
        isEmptyLibrary ? localWallHint(sectionActions.some(action => action.id === 'import-folder'), t) : undefined
    ), [isEmptyLibrary, sectionActions, t]);

    useLibraryHomeListRegistration({
        enabled: !isEmptyLibrary,
        getState: (): LibraryHomeListState => ({
            tab: 'folia',
            directoryKey: common.directoryKey,
            hiddenScope: common.hiddenScope,
            sections: sections.map(entry => ({ id: entry.key, label: entry.label, active: entry.active })),
            items,
            isLoading: false,
            actions: sectionActions.map(action => ({ id: action.id, label: t(action.labelKey), disabled: action.disabled })),
            batchSelectionType: onLocal ? localBatchSelectionType(local.activeSection.key) : null,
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
        importPlaylistFile: canImportPlaylist ? async file => (await homeActions.importPlaylistFile(file)).ok : undefined,
    });

    const menuKey = sectionActions.map(action => `${action.id}:${action.labelKey}:${action.disabled}:${action.pending}`).join('|');
    const menu = useMemo<BravaisSeamMenuItem[]>(() => sectionActions.map(action => ({
        id: `home-${action.id}`,
        label: t(action.labelKey),
        disabled: action.disabled,
        icon: ACTION_ICONS[action.id as keyof typeof ACTION_ICONS],
        priority: quickPriority(`home-${action.id}`),
        busy: action.pending,
        run: () => runActionRef.current(action.id),
    // sectionActions 每次渲染都是新数组：按内容比较。
    // eslint-disable-next-line react-hooks/exhaustive-deps
    })), [menuKey, t]);

    const latest = useRef({ homeActions, onOpenGridView });
    latest.current = { homeActions, onOpenGridView };
    const onOpen = useMemo(() => (card: LibraryHomeCard) => {
        const tagKey = songNoteTagOfCard(card);
        if (tagKey) {
            openSongNoteTag(tagKey);
            return;
        }
        const group = card.raw as LocalLibraryGroup;
        if (group) latest.current.homeActions.openLocalGroup(group, latest.current.onOpenGridView);
    }, []);
    // 直达入口：本地三项给「全部歌曲」，歌单 / 标签给聚合歌单（「我喜欢的音乐」）。和原先两页各自的一样。
    const shortcutCards = onLocal
        ? local.sections.filter(entry => entry.key === 'songs').flatMap(entry => entry.cards)
        : folia.cards;

    return (
        <>
            <input
                ref={playlistFileInputRef}
                type="file"
                accept=".m3u,.m3u8,.json,audio/x-mpegurl,application/vnd.apple.mpegurl,application/json"
                hidden
                data-bravais-playlist-file
                onChange={(event) => {
                    const file = event.target.files?.[0];
                    event.target.value = '';
                    if (file) void homeActions.importPlaylistFile(file);
                }}
            />
            <BravaisHomeDirectory
                {...common}
                layerKey="home:folia"
                source="local"
                section={section}
                items={items}
                isLoading={false}
                emptyMessage={onTags ? t('home.foliaTagsEmpty') : onLocal ? local.activeSection.emptyMessage : t('home.foliaEmpty')}
                wallHint={wallHint}
                meta={meta}
                sections={sections}
                onSelectSection={onSelectSection}
                menu={menu}
                batchConfig={isEmptyLibrary ? undefined : batchConfig}
                panelTitle={onTags ? t('home.foliaSectionTags') : onLocal ? local.activeSection.label : t('home.foliaTitle')}
                onOpen={onOpen}
                bounded={onTags}
                shortcutCards={isEmptyLibrary ? NO_CARDS : shortcutCards}
            />
        </>
    );
};

export default BravaisHomeZilq;
