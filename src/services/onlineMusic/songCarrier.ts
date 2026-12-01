import type { SongResult } from '../../types';
import type { SongCounterpartsUnavailable } from './songCounterparts';
import { getOnlineProviderIdForSong, withAudioCarrier } from '../../utils/appPlaybackGuards';
import { listSongCounterpartTargets, resolveSongCounterparts } from './songCounterparts';
import { forgetTriedCarriers, triedCarrierSourcesOf } from './carrierTried';

// src/services/onlineMusic/songCarrier.ts
// 「改由别的音源播放这首」：歌还是那首（身份、红心、历史、歌单、上报都不变），只有音频换成另一个音源里
// 同一首歌的。播放一侧读 utils/appPlaybackGuards 的 getAudioCarrier。
//
// 只问音源自己声明的精确对应（songs@1.counterpartSources / getCounterparts）：凭 id 换算出它自己的那一首，
// 不搜索、不按歌名歌手去猜——按名字找同曲是另一个决定（版本、时长、母带都要另立规矩），不在这里。
// 停用、只用于匹配、没配好、答不了这件事的音源不算候选，由 songCounterparts 统一判，这里不重复。

export interface SongCarrier {
    /** The song as it plays now: the same song, its audio taken from `sourceId`. */
    song: SongResult;
    /** The source the audio comes from: its label, its mark, and the log line. */
    sourceId: string;
}

/**
 * 一次「这首歌这个音源放不了」最多试几家载体。给得出对应歌却放不出来是常有的事，
 * 所以不是试一家就放弃；也不无限试，免得一个页面卡在一次播放上。
 */
export const CARRIER_ATTEMPTS = 3;

export interface SongCarrierDeps {
    listTargets(originSourceId: string): ReadonlyArray<{ sourceId: string; unavailable?: SongCounterpartsUnavailable }>;
    resolve(targetSourceId: string, song: SongResult): Promise<SongResult | null>;
}

export interface SongCarrierOptions {
    /**
     * 不必再问的音源：已经试过、刚刚才失败的那一家，或者正是这首歌现在的载体。
     * 换载体失败后要接着找下一家，靠的就是这个——不加它，同一家会被反复问，最后在两次播放之间打转。
     */
    exclude?: readonly string[];
    /**
     * 只准问这几家（白名单）。给「下载只走洛雪」这类按用途限定的调用方用：
     * 与其在调用点自己过滤答案，不如让这里一开始就问对的那几家。
     */
    only?: readonly string[];
}

const defaultDeps: SongCarrierDeps = {
    listTargets: originSourceId => listSongCounterpartTargets(originSourceId),
    resolve: async (targetSourceId, song) => (await resolveSongCounterparts(targetSourceId, [song])).songs[0] ?? null,
};

/**
 * The sources that could play `song` from their own copy of it, in the order they are asked. Empty for
 * a song that is not an online one, and where no source declares a counterpart of its platform now.
 * Used as the command's availability check, so it stays synchronous and asks nobody.
 *
 * 只按 `options.exclude`（这一次明确不再问的那几家）过滤，**不**排除「以前试过、没成功」的：
 * 这个列表回答的是「还有没有别的音源能放这首」，试失败一家不该让入口从此消失。
 * 按记录排掉是 resolveSongCarrier 的事。
 */
export const listSongCarrierSources = (
    song: SongResult | null | undefined,
    options: SongCarrierOptions = {},
    deps: SongCarrierDeps = defaultDeps,
): string[] => {
    if (!song) return [];
    const providerId = getOnlineProviderIdForSong(song);
    if (!providerId) return [];
    const skip = new Set(options.exclude ?? []);
    const allow = options.only ? new Set(options.only) : null;
    return deps.listTargets(providerId)
        .filter(target => !target.unavailable && !skip.has(target.sourceId) && (!allow || allow.has(target.sourceId)))
        .map(target => target.sourceId);
};

/**
 * The first source that has a copy of `song`, as the song playing from it; null where none has one.
 * A source that fails to answer is passed over: one bad source does not keep the others from being asked.
 * `exclude`: sources not to ask (the one that just failed, the carrier it already plays from).
 *
 * 以前没成的音源（carrierTried）也排掉，所以命令面板连点两次、切档换载体失败后再要一次，
 * 都会接着问下一家，而不是又撞回同一家。全都试过一遍了就从第一家重来，而不是答「没有」。
 */
export const resolveSongCarrier = async (
    song: SongResult,
    options: SongCarrierOptions = {},
    deps: SongCarrierDeps = defaultDeps,
): Promise<SongCarrier | null> => {
    const hard = new Set(options.exclude ?? []);
    const remembered = new Set(triedCarrierSourcesOf(song).filter(sourceId => !hard.has(sourceId)));
    let sources = listSongCarrierSources(song, options, deps).filter(sourceId => !remembered.has(sourceId));
    if (sources.length === 0 && remembered.size > 0) {
        // 每家都试过一次了：从头再来一遍总比说「没有载体」强（用户可能刚登录、刚换了脚本）。
        forgetTriedCarriers(song);
        sources = listSongCarrierSources(song, options, deps);
    }
    for (const sourceId of sources) {
        const found = await deps.resolve(sourceId, song).catch((error: unknown) => {
            console.warn(`[SongCarrier] "${sourceId}" did not answer for "${song.name}":`, error);
            return null;
        });
        if (!found) continue;
        console.log(`[SongCarrier] "${song.name}" plays from ${sourceId} (${found.id})`);
        return { song: withAudioCarrier(song, found), sourceId };
    }
    return null;
};
