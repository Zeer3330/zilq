// src/components/app/search/searchPlatformNav.ts
// 洛雪聚合四家平台时的结果导航顺序：酷狗 → 网易云 → QQ 音乐 → 酷我。
// 只按分组键排序，名字沿用结果自带的平台标记（宿主不翻译平台名）。
// 结果里没出现的平台不显示；出现但不在名单里的平台排在最后，保持稳定。

export const SEARCH_PLATFORM_NAV_ORDER = ['kg', 'wy', 'tx', 'kw'] as const;

/** 平台在导航（也就是结果分组）里的次序；名单外的平台排在后面，保持原有相对顺序。 */
export const platformOrderRank = (key: string): number => {
    const index = (SEARCH_PLATFORM_NAV_ORDER as readonly string[]).indexOf(key.toLowerCase());
    return index < 0 ? SEARCH_PLATFORM_NAV_ORDER.length : index;
};

export interface PlatformNavItem {
    key: string;
    label: string;
    /** 这个平台分组在虚拟列表里的首行下标。 */
    rowIndex: number;
    count: number;
}

/** 把分组行按指定顺序排成导航项；`groups` 是结果里实际有的平台分组。 */
export const orderPlatformNav = (
    groups: ReadonlyArray<{ key: string; label: string; rowIndex: number; count: number }>,
): PlatformNavItem[] => {
    const byKey = new Map(groups.map(group => [group.key.toLowerCase(), group]));
    const ordered: PlatformNavItem[] = [];
    const used = new Set<string>();
    for (const key of SEARCH_PLATFORM_NAV_ORDER) {
        const group = byKey.get(key);
        if (group) {
            ordered.push(group);
            used.add(key);
        }
    }
    // 名单外的平台（未来音源加的）按结果里出现的顺序接在后面，不让它们消失。
    for (const group of groups) {
        const key = group.key.toLowerCase();
        if (!used.has(key)) {
            ordered.push(group);
            used.add(key);
        }
    }
    return ordered;
};
