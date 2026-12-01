import type { SongResult } from '../../types';
import type { OnlineProviderId } from '../../types/onlineMusic';
import { getAudioCarrier, getOnlineProviderIdForSong, withAudioCarrier } from '../../utils/appPlaybackGuards';
import { listSongCarrierSources } from './songCarrier';
import { officialIdentityOf, platformOfProvider } from './songPlatforms';

// src/services/onlineMusic/playbackPlan.ts
// 「这首歌这次该由谁出声、还能问谁」的唯一回答处。
//
// 以前这件事散在五个调用点：播放失败（presentUnplayableSong）、命令面板、音质页切档、下载、预取。
// 每一处都自己组合「身份方行不行 / 谁能替 / 谁不许问」，于是同一条规则（比如下载只走洛雪）只写在其中一处。
// 这里把它们收成一个同步的、不发请求的纯函数：调用方拿到计划，再按计划去问音源。
//
// 刻意不 await：命令面板要拿它当「这个命令现在还可用吗」的同步判断（能问谁只看音源声明表）。
// 真正的换算（洛雪按 id 给出对应歌）仍然由 resolveSongCarrier 依次去问，失败一家换下一家。

/**
 * 这一次要它干什么。同样的歌，不同用途能问的音源不一样：
 * - `play` / `quality`：谁有同一首就问谁，声音从别家出没关系；
 * - `manual-carrier`：用户手动按的「改由其它音源播放」，同上；
 * - `download` / `prefetch`：要的是一份能落盘/能预热的地址，只走洛雪（它按平台键取链）；
 * - `lyrics`：只关心歌词，不涉及出声，这里不给候选（歌词有自己的路由，见 lxOfficialLyrics）。
 */
export type PlaybackIntent = 'play' | 'quality' | 'manual-carrier' | 'download' | 'prefetch' | 'lyrics';

export interface PlaybackPlan {
    /** 这首歌自己那一份，原样带出（P1 阶段不做身份改写；包装仍在播放控制器里）。 */
    identity: SongResult;
    /** 身份方的音源；不是在线歌时 null。 */
    identityProviderId: OnlineProviderId | null;
    /** 现在实际出声的那一家：有载体就是载体，没有就是身份方。 */
    soundingProviderId: OnlineProviderId | null;
    /** 可以去问「同一首」的音源，按问的先后。空 = 没有别的音源能替这首。 */
    carrierSources: string[];
}

export interface PlaybackPlanDeps {
    /** 谁声明了「能替这一家答对应歌曲」，按顺序（默认读音源声明表，见 songCarrier）。 */
    listCarrierSources(song: SongResult): string[];
}

const defaultDeps: PlaybackPlanDeps = {
    listCarrierSources: song => listSongCarrierSources(song),
};

/** 下载/预取要的是一家能给地址的音源：洛雪按平台键取链，别的音源没有「给我这个文件」的口径。 */
const DOWNLOAD_CARRIER = 'lxmusic';

/**
 * 洛雪歌按平台标签换成官方身份、洛雪留作音频载体：音质页、账号区、红心、历史、队列都按身份走，
 * 声音还是洛雪出的。
 *
 * 只要平台映射得出来就换（不再看「当前登录的是不是这一家」）：同一个文件不该因为用户换了登录平台
 * 就在红心/历史里变成两份。旧记录（`online:lxmusic:kg:…`）不迁移，红心靠 getUnifiedLikeKeys 认两个键。
 *
 * 已经挂了载体的歌（受限歌自动换载体、用户手动换过源）身份本就是官方平台，不重复包装；
 * 平台映射不出来（酷我）或 id 形状不对时原样返回。
 */
export const wrapSourceSongForPlayback = (song: SongResult): SongResult => {
    if (getOnlineProviderIdForSong(song) !== 'lxmusic' || getAudioCarrier(song)) return song;
    const official = officialIdentityOf(song);
    return official ? withAudioCarrier(official.song, song) : song;
};

/**
 * 按用途算这次的计划。纯函数，不发请求，可以每次渲染都调。
 *
 * 播放/换档/手动换源三种意图返回的 `identity` 已经是可以直接放的那首歌（洛雪歌已换成官方身份 + 载体）；
 * 下载/预取给的是原样，因为它们要按平台去问文件，不需要包装。
 */
export const planPlayback = (
    song: SongResult | null | undefined,
    intent: PlaybackIntent,
    deps: PlaybackPlanDeps = defaultDeps,
): PlaybackPlan => {
    if (!song) {
        return { identity: song as unknown as SongResult, identityProviderId: null, soundingProviderId: null, carrierSources: [] };
    }
    const onlineProviderId = getOnlineProviderIdForSong(song);
    if (!onlineProviderId) {
        // 本地 / Navidrome / 舞台：没有「另一个音源里的同一首」这回事，也没有包装。
        return { identity: song, identityProviderId: null, soundingProviderId: getOnlineProviderIdForSong(song), carrierSources: [] };
    }
    const declared = deps.listCarrierSources(song);
    if (intent === 'lyrics') {
        return { identity: song, identityProviderId: onlineProviderId, soundingProviderId: onlineProviderId, carrierSources: [] };
    }
    if (intent === 'download' || intent === 'prefetch') {
        // 身份方本来就能下载的那几家（酷狗/网易/QQ/洛雪）才谈得上「从洛雪取文件」；
        // 别的平台（例如只有信息没有地址的音源）连这条路都没有。
        const downloadable = onlineProviderId === DOWNLOAD_CARRIER || Boolean(platformOfProvider(onlineProviderId));
        return {
            identity: song,
            identityProviderId: onlineProviderId,
            soundingProviderId: onlineProviderId,
            carrierSources: downloadable ? declared.filter(sourceId => sourceId === DOWNLOAD_CARRIER) : [],
        };
    }
    const identity = wrapSourceSongForPlayback(song);
    const identityProviderId = getOnlineProviderIdForSong(identity) ?? onlineProviderId;
    const carrier = getAudioCarrier(identity);
    const soundingProviderId = (carrier ? getOnlineProviderIdForSong(carrier) : null) ?? identityProviderId;
    return { identity, identityProviderId, soundingProviderId, carrierSources: declared };
};

/** 这次能用哪几家：给 resolveSongCarrier 的白名单（空数组时别调它）。 */
export const carrierWhitelistOf = (plan: PlaybackPlan): string[] => plan.carrierSources;
