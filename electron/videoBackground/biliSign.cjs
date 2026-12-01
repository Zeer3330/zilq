'use strict';

const { createHash } = require('node:crypto');

// electron/videoBackground/biliSign.cjs
// B 站 wbi 签名。置换表是公开的固定算法（长期不变），签名过程没有网络，纯函数，便于单测。

/** wbi 签名的固定置换表。 */
const MIXIN_KEY_ENC_TAB = [
    46, 47, 18, 2, 53, 8, 23, 32, 15, 50, 10, 31, 58, 3, 45, 35,
    27, 43, 5, 49, 33, 9, 42, 19, 29, 28, 14, 39, 12, 38, 41, 13,
    37, 48, 7, 16, 24, 55, 40, 61, 26, 17, 0, 1, 60, 51, 30, 4,
    22, 25, 54, 21, 56, 59, 6, 63, 57, 62, 11, 36, 20, 34, 44, 52,
];

const md5 = (text) => createHash('md5').update(text, 'utf8').digest('hex');

/** 把 imgKey + subKey 按置换表重排，取前 32 位。 */
const getMixinKey = (original) => {
    let out = '';
    for (const index of MIXIN_KEY_ENC_TAB) out += original[index] || '';
    return out.slice(0, 32);
};

/**
 * 给查询参数补上 wts 与 w_rid。
 * @param {Record<string, string | number>} params
 * @param {string} imgKey
 * @param {string} subKey
 * @param {number} [nowMs] 注入当前时间，测试用。
 */
const signQuery = (params, imgKey, subKey, nowMs = Date.now()) => {
    const mixinKey = getMixinKey(`${imgKey}${subKey}`);
    const wts = Math.floor(nowMs / 1000);
    const all = { ...params, wts };

    const query = Object.keys(all)
        .sort()
        .map((key) => {
            // B 站服务端会先去掉这几个字符再算签名，本地必须一致。
            const value = String(all[key] ?? '').replace(/[!'()*]/g, '');
            return `${encodeURIComponent(key)}=${encodeURIComponent(value)}`;
        })
        .join('&');

    return `${query}&w_rid=${md5(query + mixinKey)}`;
};

module.exports = { MIXIN_KEY_ENC_TAB, getMixinKey, signQuery };
