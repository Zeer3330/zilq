// src/utils/lyrics/autoMatchPolicy.ts
// 「own 歌词 vs autoMatch 跨源搜索」的通用决策规则，对所有音源一视同仁。
//
// own 歌词是这首歌所属平台用精确 id 拿到的歌词（洛雪歌按实际平台取到的官方歌词也算）。
// autoMatch 是按歌名+歌手+时长去别家搜的，可能不准、也要几百毫秒~几秒。规则：
//   - own 已是逐字版：它就是权威，不再 autoMatch，也不让别家覆盖（同等级优先 own）。
//   - own 只是行级：可以 autoMatch，但只有找到逐字版才升级替换；别家也只是行级就保留 own。
//   - 没有 own：照常 autoMatch 择优。
// 另外保留两条既有前提：用户没开「自动使用最佳歌词」、或这首歌已有权威歌词选择（导入/覆盖），都不 autoMatch。

export interface AutoMatchGate {
    /** 用户是否开了「自动使用最佳歌词」。 */
    autoUseBestLyric: boolean;
    /** 这首歌是否已有权威歌词选择（导入的、或之前匹配确定的覆盖）。 */
    hasAuthoritativeSelection: boolean;
    /** 既有规则：平台要求保留自己的逐字时间时不搜别家。 */
    keepsOwnWordTiming: boolean;
    /** own 歌词是否用精确 id 拿到（能作为权威）；不是时上面的逐字规则不适用。 */
    ownIsExact: boolean;
    /** own 歌词是否是逐字版。 */
    ownIsWordByWord: boolean;
}

/** 是否要跑 autoMatch。 */
export const shouldRunAutoMatch = (gate: AutoMatchGate): boolean => {
    if (!gate.autoUseBestLyric || gate.hasAuthoritativeSelection) return false;
    if (gate.keepsOwnWordTiming) return false;
    // 通用规则：own 是精确 id 拿到的逐字版，已足够好，不必跨源搜同级的替代。
    if (gate.ownIsExact && gate.ownIsWordByWord) return false;
    return true;
};

export interface AutoMatchReplace {
    /** own 歌词是否用精确 id 拿到。 */
    ownIsExact: boolean;
    /** own 歌词是否是逐字版。 */
    ownIsWordByWord: boolean;
    /** autoMatch 找到的候选是否是逐字版。 */
    matchIsWordByWord: boolean;
}

/** autoMatch 的结果能否替换 own 歌词（同等级优先 own）。 */
export const shouldReplaceWithMatch = (r: AutoMatchReplace): boolean => {
    if (!r.ownIsExact) return true;               // 没有权威 own：照常择优
    if (r.ownIsWordByWord) return false;          // own 已是逐字：不让别家覆盖
    return r.matchIsWordByWord;                   // own 只是行级：只有逐字候选才升级
};
