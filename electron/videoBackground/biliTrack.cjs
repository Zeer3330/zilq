'use strict';

// electron/videoBackground/biliTrack.cjs
// 在 DASH 视频轨里挑一条能放出来的。纯函数。

/**
 * 选择规则：编码器兼容性优先，同编码器里取不超过上限的最高档。
 *   AVC(H.264)  →  Chromium 一定吃得下
 *   AV1         →  Chromium 自带解码器
 *   HEVC(H.265) →  看系统有没有装解码器，最后
 * 4K 在 B 站没有 AVC，这样选会落到 AV1，而不是一条放不出来的 HEVC。
 *
 * @param {Array<object>} tracks dash.video
 * @param {number} qn 上限
 * @returns {{url: string, backupUrl: string[], id: number, codecid: number, width: number, height: number} | null}
 */
const pickVideoTrack = (tracks, qn) => {
    const usable = (Array.isArray(tracks) ? tracks : [])
        .map((track) => ({
            url: track.baseUrl || track.base_url || '',
            backupUrl: track.backupUrl || track.backup_url || [],
            id: Number(track.id) || 0,
            codecid: Number(track.codecid) || 0,
            width: Number(track.width) || 0,
            height: Number(track.height) || 0,
        }))
        .filter((track) => track.url);

    if (!usable.length) return null;

    const underCap = usable.filter((track) => track.id <= qn);
    const pool = underCap.length ? underCap : usable;

    const groups = [
        pool.filter((track) => track.codecid === 7),
        pool.filter((track) => track.codecid === 13),
        pool.filter((track) => track.codecid === 12),
        pool.filter((track) => ![7, 12, 13].includes(track.codecid)),
    ];

    for (const group of groups) {
        if (!group.length) continue;
        group.sort((a, b) => b.id - a.id);
        return group[0];
    }
    return null;
};

/** 清晰度档位 → B 站 qn。只当上限用，实际拿得到哪档看账号权益。 */
const QUALITY_QN = Object.freeze({
    '4k': 120,
    '1080p60': 116,
    '1080p': 80,
    '720p': 64,
    '480p': 32,
});

const qnOf = (quality) => QUALITY_QN[String(quality)] || QUALITY_QN['1080p'];

module.exports = { pickVideoTrack, QUALITY_QN, qnOf };
