import React, { useMemo, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import type { LibraryCollectionDescriptor } from '../../core/collection/collection.contract';
import type { LibraryHiddenScope } from '../../core/directory/directory.contract';
import type {
    LibraryHomeActionsController,
    LibraryHomeCard,
    LibraryHomeListState,
    LibraryHomeOnlineSource,
    LibraryHomeTabKey,
    LibraryNavidromeHomeResource,
} from '../../core/home/homeModel.contract';
import type { LibraryDeclaredActions } from '../../core/suite/suite.contract';
import type { LibraryAccountController } from '../../core/account/account.contract';
import { isPersonalFmCard } from '../../core/home/homeCards';
import { isNavidromeHomeSection, resolveNavidromeCollectionType } from '../../core/home/navidrome/navidromeHomeModel';
import type { LibraryHomeOnlineList } from '../../core/home/online/useLibraryHomeOnline';
import { useLibraryHomeNavidrome } from '../../core/home/navidrome/useLibraryHomeNavidrome';
import { useLibraryHomeActions } from '../../core/home/useLibraryHomeActions';
import { useLibraryHomeListRegistration } from '../../core/home/useLibraryHomeSurfaceRegistration';
import type { BravaisHomeTool } from './bravaisHomeModels';
import type { BravaisSeamMenuItem } from './bravaisSeamModels';
import type { BravaisHomeChrome } from './useBravaisHomeChrome';
import BravaisHomeDirectory from './BravaisHomeDirectory';
import { availableLocalEntryLabel, onlineWallHint } from './bravaisEmptyWallHint';
import { useBravaisHomeAccount } from './useBravaisHomeAccount';
import { quickPriority } from './bravaisSeamQuickCells';

// src/library/suites/bravais/BravaisHomeSources.tsx
// bravais 首页来源的墙（设计稿 §10.5）：在线（账户歌单 / 电台 / 收藏专辑）、Navidrome（五个 section）。
// 本地与 Folia 合成了一处（BravaisHomeZilq）。与 TUI 的 LibraryTuiHomeLists 同一个结构：每个来源只在显示时
// 挂载（Navidrome 概览、本地文件夹树都是进页签时 ensure），数据、section、动作与打开都来自 Library Core 的首页模型与
// 首页资源；每个来源把自己的列表交给首页 surface 句柄（useLibraryHomeListRegistration），行为探针读它。
// 墙本身（目录会话、批量、隐藏、层描述）是 BravaisHomeDirectory。私人 FM 卡直接播放（openOnlineCard 判定），不进新层。
// 特殊集合的直达入口：在线页签看当前页签自己的卡（我喜欢的音乐、云盘在歌单页签，私人 FM、每日推荐在电台页签——电台数据
// 只在电台页签读，别的页签不为入口多发请求）；本地看文件夹那一行（全部歌曲），Navidrome 看歌单 section
// （随机、收藏），都不限当前 section。

type BravaisHomeSourceCommonProps = {
    chrome: BravaisHomeChrome;
    directoryKey: string;
    hiddenScope: LibraryHiddenScope;
    declaredActions: LibraryDeclaredActions;
    isInteractive: boolean;
    homeActions: LibraryHomeActionsController;
    onOpenGridView: (collection: LibraryCollectionDescriptor) => void;
};

/** 本地动作在工具格里的图标已经跟着本地墙并进 Zilq（BravaisHomeZilq）。 */

export const BravaisHomeOnline: React.FC<BravaisHomeSourceCommonProps & {
    tab: LibraryHomeTabKey;
    online: LibraryHomeOnlineSource;
    list: LibraryHomeOnlineList;
    /** B10：账户 controller（窄缝里的平台切换与登出）。 */
    account: LibraryAccountController;
}> = ({ tab, online, list, account: accountController, homeActions, onOpenGridView, ...common }) => {
    const { t } = useTranslation();
    const showList = online.accountView === 'authenticated';
    useLibraryHomeListRegistration({
        enabled: showList,
        getState: (): LibraryHomeListState => ({
            tab,
            directoryKey: common.directoryKey,
            hiddenScope: common.hiddenScope,
            sections: [],
            items: list.items,
            isLoading: list.isLoading,
            actions: [],
            batchSelectionType: null,
        }),
        setSection: () => false,
        runAction: () => false,
    });
    // 未登录 / 无账户 / 解析中：墙空着，缝里说原因（平台切换与登录在 B10 的账户位里）。
    // fb3（用户实测）：未登录时不再显示「先搜几首喜欢的歌试试看」（grid / TUI 仍用 home.guestTitle），缝里只有
    // 「连接在线平台」入口；登录过期仍要说。
    const emptyMessage = online.accountView === 'guest'
        ? (online.needsRelogin ? t('status.loginExpired') : undefined)
        : online.accountView === 'resolving' ? t('home.loadingLibrary') : list.emptyMessage;
    // 未登录时墙不再整面空白：墙面上写一段背景说明（连接在线平台，或者去 Zilq 的本地分区导入文件夹）。
    const localTab = availableLocalEntryLabel(common.chrome.tabs);
    const { accountView, needsRelogin, providerLabel } = online;
    const wallHint = useMemo(
        () => onlineWallHint({ accountView, needsRelogin, providerLabel }, localTab, t),
        [accountView, localTab, needsRelogin, providerLabel, t],
    );
    // B10：账户位里的平台切换（account-select / account-logout）。
    const account = useBravaisHomeAccount(accountController, online);
    const latest = useRef({ homeActions, providerId: online.providerId, onOpenGridView });
    latest.current = { homeActions, providerId: online.providerId, onOpenGridView };
    const onOpen = useMemo(() => (card: Parameters<LibraryHomeActionsController['openOnlineCard']>[0]) => {
        const { homeActions: actions, providerId, onOpenGridView: open } = latest.current;
        void actions.openOnlineCard(card, providerId, open);
    }, []);
    return (
        <BravaisHomeDirectory
            {...common}
            layerKey={`home:${tab}`}
            source="online"
            section={tab}
            items={showList ? list.items : []}
            isLoading={showList && list.isLoading}
            emptyMessage={emptyMessage}
            wallHint={wallHint}
            meta={online.providerLabel}
            sections={common.chrome.onlineSections}
            onSelectSection={common.chrome.onSelectOnlineSection}
            account={account}
            panelTitle={list.title}
            onOpen={onOpen}
            isDirect={isPersonalFmCard}
        />
    );
};

export const BravaisHomeNavidrome: React.FC<BravaisHomeSourceCommonProps & {
    meta: string;
    overview: LibraryNavidromeHomeResource;
}> = ({ meta, overview, homeActions, onOpenGridView, ...common }) => {
    const { t } = useTranslation();
    const navidrome = useLibraryHomeNavidrome(overview);
    const { config, section, setSection, isLoading } = navidrome;
    const canRefresh = common.declaredActions.actions.includes('home-refresh-navidrome');
    const actions = canRefresh ? navidrome.actions : [];

    useLibraryHomeListRegistration({
        enabled: Boolean(config),
        getState: (): LibraryHomeListState => ({
            tab: 'navidrome',
            directoryKey: common.directoryKey,
            hiddenScope: common.hiddenScope,
            sections: navidrome.sections.map(entry => ({ id: entry.key, label: entry.label, active: entry.active })),
            items: navidrome.items,
            isLoading,
            actions: actions.map(action => ({ id: action.id, label: t(action.labelKey) || action.fallbackLabel || '', disabled: action.disabled })),
            batchSelectionType: null,
        }),
        setSection: id => {
            if (!isNavidromeHomeSection(id)) return false;
            setSection(id);
            return true;
        },
        runAction: id => {
            const action = actions.find(candidate => candidate.id === id);
            if (!action || action.disabled) return false;
            void navidrome.refresh();
            return true;
        },
    });

    const latest = useRef({ navidrome, homeActions, onOpenGridView });
    latest.current = { navidrome, homeActions, onOpenGridView };
    const sections = useMemo(() => navidrome.sections.map(entry => ({ key: entry.key, label: entry.label, active: entry.active })), [navidrome.sections]);
    const onSelectSection = useMemo(() => (key: string) => {
        if (isNavidromeHomeSection(key)) latest.current.navidrome.setSection(key);
    }, []);
    const refresh = actions[0];
    const refreshLabel = refresh ? t(refresh.labelKey) || refresh.fallbackLabel || '' : null;
    const hasConfig = Boolean(config);
    const sourceTools = useMemo<BravaisHomeTool[]>(() => (refreshLabel !== null && hasConfig ? [{
        id: 'refresh-navidrome',
        label: refreshLabel,
        busy: isLoading,
        disabled: isLoading,
        run: () => void latest.current.navidrome.refresh(),
    }] : []), [hasConfig, isLoading, refreshLabel]);
    const onOpen = useMemo(() => (card: Parameters<LibraryHomeActionsController['openNavidromeCard']>[0]) => {
        const { navidrome: current, homeActions: actionsController, onOpenGridView: open } = latest.current;
        actionsController.openNavidromeCard(card, resolveNavidromeCollectionType(current.section, card.id), open);
    }, []);
    // 直达入口（随机、收藏）在歌单 section 里：不经墙打开时按那张卡自己的 section 定集合类型（与在歌单墙上点它一样）。
    const openShortcut = useMemo(() => (card: Parameters<LibraryHomeActionsController['openNavidromeCard']>[0]) => {
        const { homeActions: actionsController, onOpenGridView: open } = latest.current;
        actionsController.openNavidromeCard(card, resolveNavidromeCollectionType('playlists', card.id), open);
    }, []);

    return (
        <BravaisHomeDirectory
            {...common}
            layerKey="home:navidrome"
            source="navidrome"
            section={section}
            items={config ? navidrome.items : []}
            isLoading={Boolean(config) && isLoading}
            emptyMessage={config ? navidrome.emptyMessage : t('navidrome.notConfigured') || 'Navidrome is not configured.'}
            meta={meta}
            sections={config ? sections : undefined}
            onSelectSection={onSelectSection}
            sourceTools={sourceTools}
            panelTitle={navidrome.title}
            onOpen={onOpen}
            shortcutCards={config ? navidrome.cardsBySection.playlists : NO_CARDS}
            openShortcut={openShortcut}
        />
    );
};

const NO_CARDS: LibraryHomeCard[] = [];
