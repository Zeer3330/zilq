import type { FoliumSourceSong } from '@folia/folium';
import type { LxPlatform } from './scripts.ts';

// sources/lxmusic/main/probeSamples.ts
// 启动探测用的固定样歌：《如果 极光类型》，三家平台都是同一首，id 用平台自己的精确值。
// 脚本按 id 取链要完整的洛雪歌结构：平台前缀 id + sourceRef.providerData.platform；
// 缺这两样，脚本会答 "not a song of this source"（CDP 实测，下载正常但探测失败就是这个原因）。

type ProbeSample = FoliumSourceSong & {
    sourceRef: {
        kind: 'online';
        providerId: 'lxmusic';
        mediaId: string;
        providerData: { platform: LxPlatform };
    };
};

export const PROBE_KEYWORD = '如果 极光类型';

const sample = (platform: LxPlatform, nativeId: string): ProbeSample => {
    const id = `${platform}:${nativeId}`;
    return {
        id,
        title: '如果',
        artists: [{ id: '0', name: '极光类型' }],
        album: { id: '', name: '如果' },
        durationMs: 185000,
        sourceRef: {
            kind: 'online',
            providerId: 'lxmusic',
            mediaId: id,
            providerData: { platform },
        },
    };
};

const FIXED: Partial<Record<LxPlatform, FoliumSourceSong>> = Object.freeze({
    wy: sample('wy', '2150439836'),
    tx: sample('tx', '003cSpLc3tIjnt'),
    kg: sample('kg', 'f72ceea6af65b3c1187da746dbbf56fb'),
});

/** 有固定精确 id 的平台直接用；没有的（如酷我）才回退到脚本自己的搜索取一首样歌。 */
export const probeSampleFor = (platform: LxPlatform, fallback: () => Promise<FoliumSourceSong | null>): Promise<FoliumSourceSong | null> => {
    const fixed = FIXED[platform];
    return fixed ? Promise.resolve(fixed) : fallback();
};
