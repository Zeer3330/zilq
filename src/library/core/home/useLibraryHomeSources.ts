import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useShallow } from 'zustand/react/shallow';
import type { HomeViewTab } from '../../../types';
import type { ProviderCollection, ProviderUser } from '../../../types/onlineMusic';
import type {
    LibraryHomeGroupKey,
    LibraryHomeGroupView,
    LibraryHomeOnlineSource,
    LibraryHomeTabView,
} from './homeModel.contract';
import type { LibraryAccountController } from '../account/account.contract';
import { homeGroupOfTab, isOnlineHomeTab, resolveHomeGroups, resolveHomeOnlineSource, resolveHomeTabs, resolveLocalUnavailableReason, translateHomeMessage, translateHomeTabs } from './homeSources';
import { resolveActiveProviderSummary } from '../account/accountRules';
import { readOnlineProviderCapabilities, readOnlineProviderLabel } from './online/onlineHomeProvider.service';
import { useSearchNavigationStore } from '../../../stores/useSearchNavigationStore';
import { useHomeLayoutSettingsStore } from '../../../stores/useHomeLayoutSettingsStore';
import { usePersonalFmCatalog } from '../../../hooks/usePersonalFmCatalog';
import { selectProviderPersonalFm, usePersonalFmModeStore } from '../../../stores/usePersonalFmModeStore';
import { getLocalLibraryAvailability } from '../../../services/localLibraryAvailability';
import { getPersonalFmSelectionLabel } from '../../../services/onlineMusic/fmModes';
import { builtinSourcesSettled } from '../../../services/onlineMusic/sourceReadiness';
import { useLibraryAccountProviders } from '../account/useLibraryAccount';

// src/library/core/home/useLibraryHomeSources.ts
// 首页的来源与页签：当前页（搜索导航 store 持有）、当前在线来源（provider、账户、能力）、
// 页签列表与不可用原因（规则在 core/home/homeSources，这里翻译）、私人 FM 卡上显示的当前模式。
// 只订阅这几样（页签、页签显示开关、FM 模式），别的 store 写入不会让首页重渲染。
// 两级页签：tabs 是全部的页，groups 把它们分进一级组（Folia、当前在线音源、本地、Navidrome），在线组的名字是当前
// 音源的名字（换音源在账户 / 登录窗口里做，页签上不带切换器）；一个音源都没启用时组名是通用的词（noOnlineSources）。

export type LibraryHomeSources = {
    tab: HomeViewTab;
    setTab: (tab: HomeViewTab) => void;
    isOnlineTab: boolean;
    online: LibraryHomeOnlineSource;
    /** 全部的页，按页签条的顺序（各组的页挨着）。 */
    tabs: LibraryHomeTabView[];
    /** 一级组（Folia 组只在 suite 要了它时有，见 folia 参数）。 */
    groups: LibraryHomeGroupView[];
    /** 当前页所在的组。 */
    group: LibraryHomeGroupKey;
    /** 一个音源都没启用：在线组的名字是通用的词，界面引到「设置 → 音源」。 */
    noOnlineSources: boolean;
    /** FM 卡上的当前模式（provider 不支持模式时为空）。 */
    personalFmModeLabel: string;
    /**
     * 本地曲库现在不可用（非 https、不支持 File System Access）时的原因，可用时为 undefined。
     * 本地三个分区并进 Zilq 之后，这一条交给 Zilq 页把三项禁掉，不再整页禁用。
     */
    localUnavailableReason?: string;
};

export const useLibraryHomeSources = ({
    account,
    navidromeEnabled = false,
    folia = false,
    localInZilq = false,
}: {
    /** 在线账户 controller：当前平台与它的账户摘要来自快照（未变时身份稳定）。 */
    account: LibraryAccountController;
    /**
     * 不再读：账户与歌单只取平台的账户摘要（Folium 2.0 方案 §7）。各 suite 仍把首页的账户交进来，留着这几个字段
     * 免得改动冻结的 TUI。
     */
    user?: ProviderUser | null;
    playlists?: ProviderCollection[];
    cloudPlaylist?: ProviderCollection | null;
    navidromeEnabled?: boolean;
    /**
     * 这套首页有 Folia 组（网格与 Bravais 给 true）。没给的（冻结的 TUI）看到的是没有 Folia 的首页：页里没有它，
     * 存下的当前页是 Folia 时按在线组上次停的那一页显示（不改存下的值，换回有 Folia 的 suite 仍在 Folia）。
     */
    folia?: boolean;
    /**
     * 本地三个分区并进了 Folia（Zilq）页：不再有单独的「本地」页，存着的当前页是 local 时按 Folia 显示并改存成 folia。
     * 网格与 Bravais 给 true；TUI 不给，仍按来源分开。
     */
    localInZilq?: boolean;
}): LibraryHomeSources => {
    const { t } = useTranslation();
    const { storedTab, rememberedOnlineTab, setTab } = useSearchNavigationStore(useShallow(state => ({
        storedTab: state.homeViewTab,
        rememberedOnlineTab: state.homeOnlineTab,
        setTab: state.setHomeViewTab,
    })));
    const mergedTab = localInZilq && storedTab === 'local' ? 'folia' : storedTab;
    const tab = mergedTab === 'folia' && !folia ? rememberedOnlineTab : mergedTab;
    const visibility = useHomeLayoutSettingsStore(useShallow(state => ({
        folia: folia && state.showHomeTabFolia,
        playlist: state.showHomeTabPlaylist,
        radio: state.showHomeTabRadio,
        explore: state.showHomeTabExplore,
        albums: state.showHomeTabAlbums,
        local: state.showHomeTabLocal,
        karaoke: state.showHomeTabKaraoke,
    })));
    // The FM card doubles as the mode readout: the card is the only place the current mode shows
    // up outside the player, and the picker can change it while this grid stays mounted.
    const { providers, activeProviderId: providerId } = useLibraryAccountProviders(account);
    const catalog = usePersonalFmCatalog(providerId);
    const personalFmSelection = usePersonalFmModeStore(state => selectProviderPersonalFm(state, providerId));
    const provider = useMemo(() => resolveActiveProviderSummary(providers, providerId), [providerId, providers]);
    const capabilities = readOnlineProviderCapabilities(providerId);
    const { userLibrary, playlists: canListPlaylists, userAlbums, recommendations, personalFmModes, explore } = capabilities;
    const online = useMemo(() => resolveHomeOnlineSource({
        providerId,
        provider,
        capabilities: { ...capabilities, userLibrary, playlists: canListPlaylists, userAlbums, recommendations, personalFmModes, explore },
        fallbackLabel: readOnlineProviderLabel(providerId),
        platformAvailable: true,
    // eslint-disable-next-line react-hooks/exhaustive-deps -- capabilities 每次读都是新对象，有意按下面用到的几个开关比较
    }), [
        // capabilities 每次读都是新对象：按用到的几个开关比较。
        canListPlaylists, explore, personalFmModes, provider, providerId, recommendations, userAlbums, userLibrary,
    ]);

    // The explore tab is gone after a switch to a provider without one, and a stored choice of it
    // may be older than the switch.
    useEffect(() => {
        // 只改存着的就是 explore 的情形：存的是 Folia、这里只是按在线组记住的页显示时不写（见 folia 参数）。
        if (storedTab === 'explore' && !online.canUseExplore) setTab('playlist');
    }, [online.canUseExplore, setTab, storedTab]);

    // 本地并进 Zilq 之后没有 local 这一页了：把存着的当前页改成 Folia，别的读者（F6 循环、命令面板）也拿到有效的 key。
    useEffect(() => {
        if (localInZilq && storedTab === 'local') setTab('folia');
    }, [localInZilq, setTab, storedTab]);

    const localAvailability = getLocalLibraryAvailability();
    const tabs = useMemo(() => translateHomeTabs(resolveHomeTabs({
        visibility,
        navidromeEnabled,
        online,
        localAvailability: { supported: localAvailability.supported, reason: localAvailability.reason },
        localInZilq,
    }), t), [localAvailability.reason, localAvailability.supported, localInZilq, navidromeEnabled, online, t, visibility]);

    // 一个音源都没启用：在线组的名字是通用的词。启动时音源模组还在注册的那一会儿列表也是空的，等它们都有过机会
    // 注册（builtinSourcesSettled）再下这个结论，免得「没有启用音源」闪一下。
    const [sourcesSettled, setSourcesSettled] = useState(false);
    useEffect(() => {
        let live = true;
        void builtinSourcesSettled().then(() => {
            if (live) setSourcesSettled(true);
        });
        return () => { live = false; };
    }, []);
    const noSources = sourcesSettled && providers.length === 0;
    const onlineLabel = noSources ? t('home.onlineGroup') : online.providerLabel;
    const groups = useMemo(
        () => resolveHomeGroups({ tabs, active: tab, onlineLabel, rememberedOnlineTab, karaokeLabel: t('home.karaokeTab') }),
        [onlineLabel, rememberedOnlineTab, tab, t, tabs],
    );

    const personalFmModeLabel = online.hasPersonalFmModes
        ? getPersonalFmSelectionLabel(personalFmSelection, (key, fallback) => t(key, fallback ?? ''), catalog)
        : '';
    // 本地曲库不可用的原因（并进 Zilq 之后由那里的三个分区自己说）。
    const localUnavailable = resolveLocalUnavailableReason({ supported: localAvailability.supported, reason: localAvailability.reason });
    const localUnavailableReason = localUnavailable ? translateHomeMessage(t, localUnavailable) : undefined;

    return {
        tab,
        setTab,
        isOnlineTab: isOnlineHomeTab(tab),
        online,
        tabs,
        groups,
        group: homeGroupOfTab(tab),
        noOnlineSources: noSources,
        personalFmModeLabel,
        ...(localUnavailableReason ? { localUnavailableReason } : {}),
    };
};
