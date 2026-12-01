// shared/mvMatch.d.mts
// mvMatch.mjs / mvMatch.cjs 的类型声明。两份实现内容一致，共用这一份声明。

// 打分只读这四个字段；声明成可选让具体条目类型能通过泛型传进来。
export interface MvMatchItem {
    title?: unknown;
    author?: unknown;
    duration?: unknown;
    play?: unknown;
}

export interface MvMatchWant {
    title?: string;
    artist?: string;
    durationMs?: number;
    ignoreCase?: boolean;
}

export interface MvMatchScore {
    total: number;
    name: number;
    artist: number;
    other: number;
    nameHit: boolean;
    artistHit: boolean;
    artistSource: 'uploader' | 'title' | null;
}

export type MvMatchRanked<T extends MvMatchItem = MvMatchItem> = { item: T; score: MvMatchScore };

export const stripTags: (text: unknown) => string;
export const normalize: (text: unknown, options?: { keepCase?: boolean }) => string;
export const parseDuration: (value: unknown) => number;
export const scoreCandidate: (item: MvMatchItem, want: MvMatchWant) => MvMatchScore | null;
export const rankCandidates: <T extends MvMatchItem>(items: T[] | unknown, want: MvMatchWant) => MvMatchRanked<T>[];
