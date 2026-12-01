import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';
import { normalize, parseDuration, rankCandidates, scoreCandidate, stripTags } from '../../../shared/mvMatch.mjs';

// test/unit/shared/mvMatch.test.ts
// MV 打分是主进程与渲染进程共用的一套规则：mjs / cjs / 老的 electron cjs 三份输出须一致，
// 否则挑片面板四个页签会出现「同一首歌、同一条 MV、分数却不同」。

const require = createRequire(import.meta.url);
const cjs = require('../../../shared/mvMatch.cjs') as typeof import('../../../shared/mvMatch.mjs');
const legacy = require('../../../electron/videoBackground/biliMatch.cjs') as typeof import('../../../shared/mvMatch.mjs');

const WANT = { title: '晴天', artist: '周杰伦', durationMs: 269_000, ignoreCase: true };
type Item = { title: string; author: string; duration: string | number; play: number };
const ITEMS: Item[] = [
    { title: '晴天 (Official MV)', author: '周杰伦', duration: '4:29', play: 100000 },
    { title: '晴天 翻唱 cover', author: '某翻唱', duration: '4:20', play: 10000 },
    { title: '周杰伦晴天高清完整版', author: '杰威尔音乐', duration: 269, play: 500000 },
    { title: '晴天 (伴奏)', author: '伴奏君', duration: '4:29', play: 3000 },
    { title: 'Zhou Jie Lun - 晴天', author: 'Jay Chou', duration: '4:29', play: 80000 },
    { title: '   ', author: 'x', duration: 0, play: 0 },
];

describe('MV 打分三份实现保持一致', () => {
    it('stripTags / normalize / parseDuration 输出一致', () => {
        for (const text of ['晴天 (Official MV)', '<em>晴天</em> 【HD】', '  ZHOU  杰 伦 ']) {
            expect(stripTags(text)).toBe(cjs.stripTags(text));
            expect(stripTags(text)).toBe(legacy.stripTags(text));
            expect(normalize(text)).toBe(cjs.normalize(text));
            expect(normalize(text)).toBe(legacy.normalize(text));
            expect(normalize(text, { keepCase: true })).toBe(cjs.normalize(text, { keepCase: true }));
        }
        for (const duration of ['4:29', 269, 'bad', 0, undefined]) {
            expect(parseDuration(duration)).toBe(cjs.parseDuration(duration));
            expect(parseDuration(duration)).toBe(legacy.parseDuration(duration));
        }
    });

    it('scoreCandidate 对同一批候选给出相同分项', () => {
        for (const item of ITEMS) {
            expect(scoreCandidate(item, WANT)).toEqual(cjs.scoreCandidate(item, WANT));
            expect(scoreCandidate(item, WANT)).toEqual(legacy.scoreCandidate(item, WANT));
        }
    });

    it('大小写敏感、含空格的歌手名与时长差分支也一致', () => {
        const wants = [
            { ...WANT, artist: 'Jay Chou', ignoreCase: false },
            { ...WANT, durationMs: 269_000 + 20_000 },  // 时长差 20s → +9
            { ...WANT, durationMs: 269_000 + 300_000 }, // 时长差 300s → -14
        ];
        const items = [
            { title: 'Jay Chou 晴天', author: '某UP', duration: 269 },
            { title: '晴天', author: '周杰伦', duration: 269 },
        ];
        for (const want of wants) {
            for (const item of items) {
                expect(scoreCandidate(item, want)).toEqual(cjs.scoreCandidate(item, want));
                expect(scoreCandidate(item, want)).toEqual(legacy.scoreCandidate(item, want));
            }
        }
    });

    it('rankCandidates 顺序与打出的分完全一致', () => {
        const order = rankCandidates(ITEMS, WANT).map(entry => entry.item.title);
        expect(order).toEqual(cjs.rankCandidates(ITEMS, WANT).map(entry => entry.item.title));
        expect(order).toEqual(legacy.rankCandidates(ITEMS, WANT).map(entry => entry.item.title));
    });
});

describe('音乐平台候选的打分语义', () => {
    it('歌名命中、歌手署名命中、时长贴近的官方 MV 排最前', () => {
        const ranked = rankCandidates(ITEMS, WANT);
        expect(ranked[0].item.title).toBe('晴天 (Official MV)');
        expect(ranked[0].score.nameHit).toBe(true);
        expect(ranked[0].score.artistSource).toBe('uploader');
    });

    it('翻唱与伴奏被压到官方投稿后面', () => {
        const ranked = rankCandidates(ITEMS, WANT);
        const official = ranked.findIndex(entry => entry.item.title === '晴天 (Official MV)');
        for (const noise of ['晴天 翻唱 cover', '晴天 (伴奏)']) {
            expect(ranked.findIndex(entry => entry.item.title === noise)).toBeGreaterThan(official);
        }
    });

    it('歌手数组拼成的署名命中歌手分；标题里带歌手名算次级信号', () => {
        const byArtist = scoreCandidate({ title: '晴天', author: '周杰伦 / 某人', duration: 269 }, WANT);
        expect(byArtist?.artistSource).toBe('uploader');
        expect(byArtist?.artist).toBe(34);
        const byTitle = scoreCandidate({ title: '周杰伦晴天', author: '未知上传者', duration: 269 }, WANT);
        expect(byTitle!.artistSource).toBe('title');
        expect(byTitle!.artist).toBe(18);
    });

    it('忽略大小写关掉时，大小写不同的歌手署名不算命中', () => {
        const want = { ...WANT, ignoreCase: false };
        expect(scoreCandidate({ title: '晴天', author: '周杰伦', duration: 269 }, want)?.artistHit).toBe(true);
        expect(scoreCandidate({ title: '晴天', author: 'ZHOUJielun', duration: 269 }, { ...want, artist: 'ZhouJieLun' })?.artistHit).toBe(false);
    });

    it('大小写敏感时，标题里的歌手名带空格也能命中', () => {
        const want = { ...WANT, artist: 'Jay Chou', ignoreCase: false };
        const hit = scoreCandidate({ title: 'Jay Chou 晴天', author: '某UP', duration: 269 }, want);
        expect(hit?.artistSource).toBe('title');
        expect(hit?.artist).toBe(18);
    });
});
