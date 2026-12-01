import React from 'react';

// src/components/app/search/SearchPlatformGroupRow.tsx
// 单曲结果按来源平台分组时，每组前面那一行：平台名 + 这一组有几首。
// 平台名与分组键来自歌曲自己的 `data.platformBadge` / `data.platformKey`（音源标的），宿主不认平台。

type SearchPlatformGroupRowProps = {
    label: string;
    count: number;
    style: React.CSSProperties;
};

const SearchPlatformGroupRow: React.FC<SearchPlatformGroupRowProps> = ({ label, count, style }) => (
    <div style={style}>
        <div className="search-group-row">
            <span className="search-group-name">{label}</span>
            <span className="search-group-count">{count}</span>
        </div>
    </div>
);

export default React.memo(SearchPlatformGroupRow);
