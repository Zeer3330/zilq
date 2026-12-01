import React from 'react';
import { Map as MapIcon } from 'lucide-react';
import { GridViewTabs, gridChromeClassesFor } from './GridViewTabs';

// src/library/suites/grid/home/HomeGridTabRow.tsx
// 首页二级页签那一行：中间是页签胶囊（可带「全部卡片」的地图入口），右侧是按页签 / 分区变化的动作胶囊。
// 墙（DesktopGrid3DSurface）与合并后的 Zilq 单曲分区共用这一行，五个分区的位置、间距与样式不会各画一套。

export interface DesktopGrid3DAction {
    id: string;
    label: React.ReactNode;
    icon?: React.ReactNode;
    onClick: () => void;
    active?: boolean;
    disabled?: boolean;
    title?: string;
}

type HomeGridTabRowProps = {
    /** 二级页签（不传或空数组时不画页签胶囊，只留动作）。 */
    tabs?: DesktopGrid3DAction[];
    /** 页签那一组的读屏名。 */
    tabsLabel?: string;
    actions?: DesktopGrid3DAction[];
    isDaylight: boolean;
    /** 「全部卡片」的地图入口；单曲分区没有墙，不给就不画。 */
    mapLabel?: string;
    onOpenMap?: () => void;
    /** 加载中且还没有页签：整行先让位给加载态（与原先墙上的判断一致）。 */
    isLoading?: boolean;
    /** 探针（Ponder）认这一组控件用。 */
    ponderId?: 'local-grid-controls';
};

export const HomeGridTabRow: React.FC<HomeGridTabRowProps> = ({
    tabs = [],
    tabsLabel,
    actions = [],
    isDaylight,
    mapLabel,
    onOpenMap,
    isLoading = false,
    ponderId,
}) => {
    const chrome = gridChromeClassesFor(isDaylight);
    const showTabs = !isLoading || tabs.length > 0;
    return (
        <div className="pointer-events-none absolute inset-x-0 top-2 z-10">
            <div className="page-measure mx-auto grid w-full grid-cols-[1fr_auto_1fr] items-center gap-3 px-4 md:px-8">
                <div />
                <div className="flex justify-center">
                    {showTabs && (
                        <GridViewTabs
                            tabs={tabs}
                            isDaylight={isDaylight}
                            onOpenMap={isLoading ? undefined : onOpenMap}
                            mapLabel={mapLabel}
                            mapIcon={<MapIcon size={13} />}
                            ponderId={ponderId}
                            label={tabsLabel}
                        />
                    )}
                </div>

                <div className="flex min-w-0 justify-end">
                    {actions.length > 0 && (
                        <div data-ponder={ponderId} className="pointer-events-auto flex flex-wrap items-center justify-end gap-2">
                            {actions.map(action => (
                                <button
                                    key={action.id}
                                    onClick={action.onClick}
                                    disabled={action.disabled}
                                    title={action.title}
                                    className={`flex h-7 items-center gap-1.5 rounded-full px-3 text-xs font-medium backdrop-blur-md transition-colors disabled:cursor-not-allowed disabled:opacity-45 ${chrome.pill} ${
                                        action.active ? chrome.strongText : chrome.softText
                                    }`}
                                >
                                    {action.icon}
                                    <span className="whitespace-nowrap">{action.label}</span>
                                </button>
                            ))}
                        </div>
                    )}
                </div>
            </div>
        </div>
    );
};

export default HomeGridTabRow;
