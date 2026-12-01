import React, { useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { FolderOpen, Loader2, Music } from 'lucide-react';
import DesktopGrid3DSurface from './DesktopGrid3DSurface';
import HomeGridTabRow from './HomeGridTabRow';
import { LocalSongsSection } from './LocalSongsSection';
import type { LocalSong, Theme } from '../../../../types';
import type { FoliaPlaylistSummary } from '../../../../types/foliaPlaylist';
import type { GridViewCollectionDescriptor } from '../../../../components/app/home/gridViewCollectionAdapters';
import type { LibraryDirectoryBatchController } from '../../../core/directory/directory.contract';
import type { LibraryLocalCatalogSnapshot } from '../../../core/home/home.contract';
import type { LibraryHomeActionsController, LibraryLocalDirectoryTreesResource } from '../../../core/home/homeModel.contract';
import type { LibraryPlaybackPort } from '../../../core/shared/ports.contract';
import type { LibraryDeclaredActions } from '../../../core/suite/suite.contract';
import type { LocalHomeRow } from '../../../core/home/localHomeModel';
import { useZilqGridHome } from './useZilqGridHome';

// src/library/suites/grid/home/ZilqGrid3DView.tsx
// 合并后的 Zilq 页：一个二级胶囊装五个分区（core/home/zilqHomeSection）——
// - 歌单：聚合歌单的卡片（「我喜欢的音乐」在最前），点开进集合页。右上角：新建歌单、调整歌单顺序、导入 M3U、打开速记簿。
// - 标签：速记簿「时刻」里打的标签，一个标签一张卡，点开去「时刻」；卡与卡之间的空隙更宽（用户定，和歌单区分开）。
// - 单曲：就在首页里平铺曲目（LocalSongsSection，播放全部 / 检索 / 排序 / 批量 / 去重），不是卡墙。
// - 专辑 / 歌手：本地曲库的卡片墙，带目录批量（分组的规则在 core/home/localHomeModel）。
// 模型（选择、动作、批量、目录 key）在 useZilqGridHome；这里只剩画：图标的组合、空状态与文件选择框。

interface ZilqGrid3DViewProps {
    playlists: FoliaPlaylistSummary[];
    localSongs: LocalSong[];
    /** 宿主的曲库实体快照（与应用其它地方同一份，不再自己另读一份）。 */
    localLibraryCatalog: LibraryLocalCatalogSnapshot;
    /** 分区选择落到本地三项时，同步写回应用的本地导航状态（TUI 与集合页回落用）。 */
    setActiveRow: (row: LocalHomeRow) => void;
    focusedPlaylistIndex: number;
    setFocusedPlaylistIndex: (index: number) => void;
    focusedFolderIndex: number;
    setFocusedFolderIndex: (index: number) => void;
    focusedAlbumIndex: number;
    setFocusedAlbumIndex: (index: number) => void;
    focusedArtistIndex: number;
    setFocusedArtistIndex: (index: number) => void;
    /** 首页动作控制器（导入文件夹、刷新、打开分组；宿主创建）。 */
    homeActions: LibraryHomeActionsController;
    /** 播放端口：「单曲」那一页的播放 / 入队 / 歌单都走它（与集合页同一份）。 */
    playback?: LibraryPlaybackPort;
    /** 本地文件夹树（首页宿主持有，见 homeResources.localDirectoryTrees；换 suite 不重读）。 */
    directoryTreesResource: LibraryLocalDirectoryTreesResource;
    /** 首页模型算好的目录会话 key（core/home/homeSources 的 resolveHomeDirectoryKey）。 */
    directoryKey: string;
    /** 批量动作控制器（宿主创建；规则在 core/directory/localDirectoryActions.service）。没有时 GridMap 不提供批量。 */
    directoryActions?: LibraryDirectoryBatchController;
    /** 网格 suite 声明的首页动作（交给 GridMap 的目录 surface 取交集）。 */
    declaredHomeActions?: LibraryDeclaredActions;
    onOpenGridView?: (collection: GridViewCollectionDescriptor) => void;
    theme: Theme;
    isDaylight: boolean;
    hasFloatingPlayer?: boolean;
    isInteractive?: boolean;
    /** 本地曲库不可用（非 https 等）时的原因：三个本地分区禁用并给出原因，歌单与标签照常可用。 */
    localUnavailableReason?: string;
}

export const ZilqGrid3DView: React.FC<ZilqGrid3DViewProps> = ({
    theme,
    isDaylight,
    hasFloatingPlayer = false,
    isInteractive = true,
    ...props
}) => {
    const { t } = useTranslation();
    const playlistFileInputRef = useRef<HTMLInputElement>(null);
    const home = useZilqGridHome({
        ...props,
        catalog: props.localLibraryCatalog,
        openPlaylistFilePicker: () => playlistFileInputRef.current?.click(),
    });

    const fileInput = (
        <input
            ref={playlistFileInputRef}
            type="file"
            accept=".m3u,.m3u8,.json,audio/x-mpegurl,application/vnd.apple.mpegurl,application/json"
            className="hidden"
            onChange={(event) => {
                const file = event.target.files?.[0];
                event.target.value = '';
                if (file) void props.homeActions.importPlaylistFile(file);
            }}
        />
    );

    // 空曲库：五个页签照常显示，只在本地分区里说「还没有本地音乐」并给导入入口（不再整页盖掉歌单与标签）。
    if (home.isEmptyLibrary) {
        return (
            <>
                {fileInput}
                <div className="w-full h-full min-h-0 relative">
                    <HomeGridTabRow
                        tabs={home.tabs}
                        tabsLabel={t('home.foliaTab')}
                        actions={home.actions}
                        isDaylight={isDaylight}
                    />
                    <div className="absolute inset-x-0 top-11 bottom-0 flex flex-col items-center justify-center gap-4 opacity-60">
                        <Music size={56} />
                        <p className="text-lg">{t('localMusic.noLocalMusic')}</p>
                        <button
                            onClick={home.localImport.run}
                            disabled={home.localImport.importBusy}
                            className="px-6 py-3 rounded-full transition-colors text-sm flex items-center gap-2 bg-white/10 hover:bg-white/20 disabled:opacity-50 disabled:cursor-not-allowed"
                        >
                            {home.localImport.importBusy ? <Loader2 size={16} className="animate-spin" /> : <FolderOpen size={16} />}
                            {home.localImport.scanning
                                ? t('options.scanning')
                                : home.localImport.importingFolder ? t('localMusic.importing') : t('localMusic.importFolder')}
                        </button>
                    </div>
                </div>
            </>
        );
    }

    // 「单曲」：就在首页里平铺曲目（不占满全屏）；磁贴（卡片铺开）才交给集合页全屏展示。
    if (home.onSongs) {
        return (
            <>
                {fileInput}
                <div data-ponder-page-scope="grid-page" className="w-full h-full min-h-0 relative">
                    <HomeGridTabRow
                        tabs={home.tabs}
                        tabsLabel={t('home.foliaTab')}
                        actions={home.actions}
                        isDaylight={isDaylight}
                    />
                    <div className="absolute inset-x-0 top-11 bottom-0">
                        <LocalSongsSection
                            songs={props.localSongs}
                            catalog={props.localLibraryCatalog}
                            playback={props.playback}
                            allSongsGroup={home.songsGroup}
                            onOpenTiles={home.openGroup}
                            isDaylight={isDaylight}
                        />
                    </div>
                </div>
            </>
        );
    }

    return (
        <>
            {fileInput}
            <DesktopGrid3DSurface
                focusMemoryScope={JSON.stringify(['zilq', home.section])}
                title={home.title}
                mapButtonLabel={t('home.allAlbums')}
                items={home.items}
                focusedIndex={home.focusedIndex}
                onFocusedIndexChange={home.setFocusedIndex}
                onSelect={(_, index) => home.onSelect(index)}
                tabs={home.tabs}
                tabsLabel={t('home.foliaTab')}
                actions={home.actions}
                cardGap={home.cardGap}
                emptyMessage={home.emptyMessage}
                theme={theme}
                isDaylight={isDaylight}
                isInteractive={isInteractive}
                hasFloatingPlayer={hasFloatingPlayer}
                playlistVisibilityScope="local"
                directoryKey={props.directoryKey}
                declaredHomeActions={props.declaredHomeActions}
                batchConfig={home.onLocal ? home.batchConfig : undefined}
                ponderControls={home.onLocal ? 'local-grid-controls' : undefined}
                gridMapPonderScope={home.onLocal ? 'local-grid-map-page' : undefined}
            />
        </>
    );
};

export default ZilqGrid3DView;
