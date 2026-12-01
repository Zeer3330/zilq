import type { OnlineProviderId } from '../types/onlineMusic';

// src/utils/songPlatformTable.ts
// 「洛雪的平台键 ↔ 内置音源」唯一的一张表（纯数据，不 import 任何东西：appPlaybackGuards 也要用它，
// 让它依赖 services/onlineMusic 会绕回来）。
//
// 洛雪是一层聚合器：歌 id 是 `<平台键>:<平台自己的 id>`（kg:<酷狗hash> / tx:<QQ songmid> / wy:<网易数字id>），
// 音频也来自那家平台。以前这条对应关系写在三处、两种方向（歌词路由、下载信息、音源侧的 counterpart 表），
// 改一处忘一处就会出现「按酷狗取歌词、按网易取详情」这种错。
//
// 表里没有的平台（酷我 kw）就是没有内置音源：映射不出来时返回 null，调用方回退到洛雪自己的接口。

export interface SongPlatformRow {
    /** 洛雪 id 前缀，也是 `sourceRef.providerData.platformKey`。 */
    key: string;
    /** 有官方接口、能当身份用的内置音源。 */
    providerId: OnlineProviderId;
    /** 平台 nativeId 的形状：不合规的不做映射，免得把乱 id 喂给官方 provider。 */
    nativeId: RegExp;
    /** 官方 provider 认的精确 id 字段（酷狗歌词读 kgHash、QQ 读 qqMid）。 */
    idField?: 'kgHash' | 'qqMid';
}

export const SONG_PLATFORMS: readonly SongPlatformRow[] = Object.freeze([
    { key: 'kg', providerId: 'kugou', nativeId: /^[0-9a-fA-F]{32}$/, idField: 'kgHash' },
    { key: 'tx', providerId: 'qq', nativeId: /^[0-9A-Za-z]{8,32}$/, idField: 'qqMid' },
    { key: 'wy', providerId: 'netease', nativeId: /^[1-9]\d{0,19}$/ },
]);

const BY_KEY = new Map(SONG_PLATFORMS.map(row => [row.key, row]));
const BY_PROVIDER = new Map<string, SongPlatformRow>(SONG_PLATFORMS.map(row => [row.providerId, row]));

/** 平台键对应的那家官方音源；表里没有（酷我）就是 null。 */
export const platformOfKey = (key: string | null | undefined): SongPlatformRow | null => (
    key ? BY_KEY.get(key.toLowerCase()) ?? null : null
);

/** 一家内置音源对应的洛雪平台键；不是这三家就是 null。 */
export const platformOfProvider = (providerId: string | null | undefined): SongPlatformRow | null => (
    providerId ? BY_PROVIDER.get(providerId) ?? null : null
);

/** 洛雪歌 id（`kg:<hash>`）拆成平台与平台自己的 id；拆不出来或形状不对时 null。 */
export const splitLxSongId = (rawId: string | number | null | undefined): { row: SongPlatformRow; nativeId: string } | null => {
    const text = String(rawId ?? '');
    const sep = text.indexOf(':');
    if (sep <= 0) return null;
    const row = platformOfKey(text.slice(0, sep));
    const nativeId = text.slice(sep + 1);
    if (!row || !nativeId || !row.nativeId.test(nativeId)) return null;
    return { row, nativeId };
};

/** 官方音源的一首歌，在洛雪那边会是哪个 id（`online:kugou:<hash>` → `kg:<hash>`）。形状不对回 null。 */
export const lxSongIdOf = (providerId: string | null | undefined, mediaId: string | number | null | undefined): string | null => {
    const row = platformOfProvider(providerId);
    const id = String(mediaId ?? '');
    if (!row || !id || !row.nativeId.test(id)) return null;
    return `${row.key}:${row.idField === 'kgHash' ? id.toLowerCase() : id}`;
};
