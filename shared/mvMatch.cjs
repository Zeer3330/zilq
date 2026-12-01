'use strict';

// shared/mvMatch.cjs
// MV 候选的匹配度打分：Electron 主进程用；渲染进程用 shared/mvMatch.mjs，两份内容须保持一致
// （test/unit/shared/mvMatch.test.ts 对照两份的输出，也对照老的 electron/videoBackground/biliMatch.cjs）。
// 评分面向挑片面板的所有来源：B 站投稿（标题 + UP 主）和音乐平台的官方 MV（标题 + 歌手数组）。

/** 标题里的 HTML 高亮标签去掉，多个空白压成一个。 */
const stripTags = (text) => String(text ?? '').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();

/**
 * 匹配用的归一化：去括号补充说明、去常见噪声词、去标点空白。
 * keepCase 时保留大小写（「歌手匹配忽略大小写」关掉时走这条）。
 */
const normalize = (text, options = {}) => {
    const base = String(text ?? '');
    const lowered = options.keepCase ? base : base.toLowerCase();
    return lowered
        .replace(/[（(\[【{][^）)\]】}]*[）)\]】}]/g, ' ')
        .replace(/\b(feat|ft|prod|remix|official|mv|music\s*video|lyrics?|video|hd|4k)\b/gi, ' ')
        .replace(/[^\p{L}\p{N}]+/gu, '')
        .trim();
};

/** 「12:34」或秒数 → 秒。解析不出来算 0。 */
const parseDuration = (value) => {
    if (typeof value === 'number' && Number.isFinite(value)) return value;
    const parts = String(value ?? '')
        .split(':')
        .map((piece) => Number(piece.trim()));
    if (!parts.length || parts.some((n) => !Number.isFinite(n))) return 0;
    return parts.reduce((total, n) => total * 60 + n, 0);
};

const NOISE = /(翻唱|翻自|cover|伴奏|karaoke|纯音乐|钢琴|吉他|演奏|弹奏|教学|曲谱|reaction|解说|直播|录播|合集|混剪|remix|鬼畜|搞笑|恶搞)/i;
const GOOD = /(\bmv\b|music\s*video|官方|official|1080|4k|中字|字幕|完整版|\bhd\b)/i;

/**
 * 一条候选对一首歌的匹配分。拆成歌名 / 歌手 / 其它三块，界面上可以说清是哪一项命中。
 * 歌手看作者的署名（B 站的 UP 主、音乐平台的歌手），标题里带歌手名算次级信号。
 *
 * item 的字段：{title, author, duration, play}；duration 可以是秒数或 mm:ss。
 * want 的字段：{title, artist, durationMs, ignoreCase}。
 */
const scoreCandidate = (item, want) => {
    const title = stripTags(item.title);
    const normalized = normalize(title);
    if (!normalized) return null;

    const name = normalize(want.title);
    const artist = normalize(want.artist);
    const uploader = normalize(item.author);
    const seconds = parseDuration(item.duration);

    let nameScore = 0;
    let artistScore = 0;
    let otherScore = 0;
    let nameHit = false;

    if (name) {
        if (normalized.includes(name)) {
            nameScore += 62;
            nameHit = true;
        } else {
            const head = name.slice(0, Math.min(6, name.length));
            if (head && normalized.includes(head)) nameScore += 16;
            else nameScore -= 26;
        }
    }

    const ignoreCase = want.ignoreCase !== false;
    const uploaderRaw = String(item.author || '');

    const uploaderHit = ignoreCase
        ? Boolean(artist) && Boolean(uploader) && uploader.includes(artist)
        : Boolean(want.artist) && uploaderRaw.includes(String(want.artist));

    // 大小写敏感时两边都用 keepCase 归一化：不然标题的空格被去掉、歌手名没去，含空格的名字（Jay Chou）永远匹配不上。
    const titleArtistHit = ignoreCase
        ? Boolean(artist) && normalized.includes(artist)
        : Boolean(want.artist) && normalize(title, { keepCase: true }).includes(normalize(want.artist, { keepCase: true }));

    const artistHit = uploaderHit || titleArtistHit;
    if (uploaderHit) artistScore += 34;
    else if (titleArtistHit) artistScore += 18;

    if (seconds >= 45 && seconds <= 900) otherScore += 12;
    if (seconds > 1800 || (seconds > 0 && seconds < 25)) otherScore -= 30;

    const plays = Number(item.play) || 0;
    otherScore += Math.min(30, Math.log10(plays + 1) * 6);

    if (GOOD.test(title)) otherScore += 14;
    if (NOISE.test(title)) otherScore -= 55;

    if (want.durationMs > 0 && seconds > 0) {
        const delta = Math.abs(seconds - want.durationMs / 1000);
        if (delta < 10) otherScore += 22;
        else if (delta < 35) otherScore += 9;
        else if (delta > 240) otherScore -= 14;
    }

    return {
        total: nameScore + artistScore + otherScore,
        name: nameScore,
        artist: artistScore,
        other: otherScore,
        nameHit,
        artistHit,
        artistSource: uploaderHit ? 'uploader' : titleArtistHit ? 'title' : null,
    };
};

/** 打分并排序，分高的在前；打不出分的条目丢掉。 */
const rankCandidates = (items, want) => (Array.isArray(items) ? items : [])
    .map((item) => ({ item, score: scoreCandidate(item, want) }))
    .filter((entry) => entry.score !== null)
    .sort((a, b) => b.score.total - a.score.total);

module.exports = {
    stripTags,
    normalize,
    parseDuration,
    scoreCandidate,
    rankCandidates,
};
