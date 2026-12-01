'use strict';

// electron/videoBackground/biliMatch.cjs
// 候选打分与排序：判断一条 B 站投稿是不是这首歌的 MV。纯函数，单测直接喂假数据。
// 打分核心抽到 shared/mvMatch.cjs，和渲染进程共用一份（对照测试在 test/unit/shared/mvMatch.test.ts）；
// 这里只留 B 站候选专有的 DTO 转换（封面要补全协议头）。

const { normalize, parseDuration, scoreCandidate, rankCandidates, stripTags } = require('../../shared/mvMatch.cjs');

/**
 * 排名结果 → 界面用的候选。cover 由调用方补全（要给 B 站图片加协议头）。
 * @param {{item: object, score: ReturnType<typeof scoreCandidate>}} entry
 * @param {(pic: string) => string} resolveCover
 */
const toCandidate = (entry, resolveCover) => ({
    bvid: String(entry.item.bvid || ''),
    title: String(entry.item.title || ''),
    author: String(entry.item.author || ''),
    cover: resolveCover(String(entry.item.pic || '')),
    durationSec: parseDuration(entry.item.duration),
    score: Math.round(entry.score.total),
    nameScore: Math.round(entry.score.name),
    artistScore: Math.round(entry.score.artist),
    nameHit: entry.score.nameHit,
    artistHit: entry.score.artistHit,
    artistSource: entry.score.artistSource,
});

module.exports = {
    stripTags,
    normalize,
    parseDuration,
    scoreCandidate,
    rankCandidates,
    toCandidate,
};
