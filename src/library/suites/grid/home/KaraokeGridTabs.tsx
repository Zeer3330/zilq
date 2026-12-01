import React from 'react';
import type { LibraryHomeGroupView, LibraryHomeTabKey } from '../../../core/home/homeModel.contract';
import type { DesktopGrid3DAction } from './DesktopGrid3DSurface';
import { GridViewTabs } from './GridViewTabs';

// src/library/suites/grid/home/KaraokeGridTabs.tsx
// K 歌组的二级页签（首页 / 我的）：画在顶部一级胶囊正下方的小胶囊里。
// K 歌两个页面都没有卡片列表，所以这一行走正常文档流、排在页面内容之前：
// 绝不能像在线组那样 absolute 浮在内容上，否则会盖住搜索框和「我的」页的统计卡。

export const buildKaraokeGridTabs = (
    group: LibraryHomeGroupView | undefined,
    active: LibraryHomeTabKey,
    onSelect: (tab: LibraryHomeTabKey) => void,
): DesktopGrid3DAction[] => {
    if (!group || group.tabs.length < 2) return [];
    return group.tabs.map(tab => ({
        id: tab.key,
        label: tab.label,
        active: tab.key === active,
        disabled: Boolean(tab.disabledReason),
        title: tab.disabledReason,
        onClick: () => onSelect(tab.key),
    }));
};

export const KaraokeGridTabsRow: React.FC<{
    tabs: DesktopGrid3DAction[];
    isDaylight: boolean;
    label: string;
}> = ({ tabs, isDaylight, label }) => {
    if (tabs.length === 0) return null;
    return (
        <div className="pointer-events-none relative z-10 flex w-full shrink-0 justify-center px-4 pb-1 pt-2" data-home-karaoke-tabs>
            <GridViewTabs tabs={tabs} isDaylight={isDaylight} label={label} />
        </div>
    );
};
