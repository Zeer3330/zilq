// src/components/app/home/desk/deskTypes.ts
// 探索台的数据形状。IPC 两端（electron/desk/*.cjs 与页面）都以这份为准。

export type DeskPlatformId = 'netease' | 'kugou' | 'qq';

/**
 * 取曲目的入口不同：
 *   special  主题推荐卡（酷狗 special_recommend 的 specialid）
 *   rank     榜单
 *   playlist 普通歌单
 */
export type DeskCollectionKind = 'special' | 'rank' | 'playlist';

export type DeskSong = {
    id: string;
    title: string;
    artist: string;
    album: string | null;
    durationMs: number | null;
    cover: string | null;
};

export type DeskPlaylist = {
    id: string;
    name: string;
    cover: string | null;
    playCount: number;
    trackCount: number;
    creator: string | null;
    tag: string | null;
};

export type DeskRank = {
    id: string;
    name: string;
    cover: string | null;
    updateFrequency: string | null;
};

export type DeskHomeView = {
    platform: DeskPlatformId;
    label: string;
    playlists: DeskPlaylist[];
    ranks: DeskRank[];
    songs: DeskSong[];
    /** 哪几块没取到（逐块降级，不当成整页失败） */
    failures: string[];
    /** 这次是不是带着用户自己的凭据读的 */
    personalized: boolean;
};

export type DeskAccountSummary = {
    saved: boolean;
    nickname: string | null;
    savedAt: number | null;
};

export type DeskCollectionResult = { platform: DeskPlatformId; id: string; songs: DeskSong[] };
export type DeskSearchResult = { platform: DeskPlatformId; keyword: string; songs: DeskSong[] };
