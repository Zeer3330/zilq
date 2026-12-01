import type { SongResult } from '../../../types';

// src/components/app/search/searchPlatformTag.ts
// 一首歌自带的「来源平台」：音源写在 `sourceRef.providerData` 上的两个通用字段——
// `platformKey`（分组键）与 `platformBadge`（给人看的平台名）。宿主不认识任何平台，
// 只把它当作行里的一个标记和一个分组键（洛雪音源聚合四家搜索时给出这两个字段）。

export type SearchPlatformTag = { key: string; label: string };

export const searchPlatformTagOf = (song: SongResult): SearchPlatformTag | null => {
    const ref = song.sourceRef;
    if (!ref || ref.kind !== 'online' || !ref.providerData) return null;
    const key = typeof ref.providerData.platformKey === 'string' ? ref.providerData.platformKey : '';
    if (!key) return null;
    const badge = typeof ref.providerData.platformBadge === 'string' ? ref.providerData.platformBadge : '';
    return { key, label: badge || key };
};
