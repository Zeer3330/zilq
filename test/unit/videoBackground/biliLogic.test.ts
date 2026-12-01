import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';

// test/unit/videoBackground/biliLogic.test.ts
// 视频背景的主进程纯逻辑：wbi 签名、候选打分、DASH 轨挑选、Range 解析。

const require = createRequire(import.meta.url);
const { getMixinKey, signQuery, MIXIN_KEY_ENC_TAB } = require('../../../electron/videoBackground/biliSign.cjs');
const { normalize, parseDuration, scoreCandidate, rankCandidates, toCandidate } = require('../../../electron/videoBackground/biliMatch.cjs');
const { pickVideoTrack, qnOf } = require('../../../electron/videoBackground/biliTrack.cjs');
const { parseRange } = require('../../../electron/videoBackground/biliProxy.cjs');

describe('wbi 签名', () => {
    it('置换表是 64 个下标，混密钥取前 32 位', () => {
        expect(MIXIN_KEY_ENC_TAB).toHaveLength(64);
        const key = getMixinKey('7cd084941338484aae1ad9425b84077c');
        expect(key.length).toBeLessThanOrEqual(32);
    });

    it('参数按 key 排序、补 wts、带 w_rid，且去掉 !\'()* 字符', () => {
        const query = signQuery({ keyword: 'a b!', page: 1 }, 'img', 'sub', 1_700_000_000_000);
        expect(query.startsWith('keyword=a%20b&page=1&wts=1700000000&w_rid=')).toBe(true);
        expect(query).not.toContain('!');
    });

    it('同样的输入给出同样的签名（时间注入后）', () => {
        const at = 1_700_000_000_000;
        expect(signQuery({ a: 1 }, 'i', 's', at)).toBe(signQuery({ a: 1 }, 'i', 's', at));
    });
});

describe('候选匹配', () => {
    const want = { title: '晴天', artist: '周杰伦', durationMs: 269_000, ignoreCase: true };

    it('归一化去掉括号补充、噪声词与标点', () => {
        expect(normalize('晴天 (Official MV) 【HD】')).toBe('晴天');
        expect(normalize('周 杰 伦')).toBe('周杰伦');
        expect(normalize('ZhouJielun', { keepCase: true })).toBe('ZhouJielun');
    });

    it('时长解析支持 mm:ss 与秒数', () => {
        expect(parseDuration('4:29')).toBe(269);
        expect(parseDuration(269)).toBe(269);
        expect(parseDuration('bad')).toBe(0);
    });

    it('歌名命中 + UP 主是歌手，分数高', () => {
        const score = scoreCandidate({ title: '晴天 - 周杰伦', author: '周杰伦', duration: '4:29', play: 100000 }, want);
        expect(score.nameHit).toBe(true);
        expect(score.artistHit).toBe(true);
        expect(score.artistSource).toBe('uploader');
        expect(score.total).toBeGreaterThan(90);
    });

    it('翻唱/伴奏被扣分，排在官方投稿后面', () => {
        const cover = scoreCandidate({ title: '晴天 翻唱 cover', author: '某翻唱', duration: '4:20', play: 10000 }, want);
        const official = scoreCandidate({ title: '晴天 - 周杰伦', author: '周杰伦', duration: '4:29', play: 100000 }, want);
        // 噪声词扣 55 分，歌名照旧命中，所以不至于负分，但一定低于官方那条
        expect(cover.total).toBeLessThan(official.total);
        const ranked = rankCandidates([
            { title: '晴天 翻唱 cover', author: '某翻唱', duration: '4:20', play: 10000 },
            { title: '晴天 - 周杰伦', author: '周杰伦', duration: '4:29', play: 100000 },
        ], want);
        expect(ranked[0].item.author).toBe('周杰伦');
    });

    it('空标题的条目直接丢掉', () => {
        expect(scoreCandidate({ title: '   ', author: 'x' }, want)).toBeNull();
    });

    it('候选 DTO 带上补全后的封面和分项', () => {
        const ranked = rankCandidates([{ bvid: 'BV1xx', title: '晴天', author: '周杰伦', pic: '//i0.hdslb.com/a.jpg' }], want);
        const dto = toCandidate(ranked[0], (pic: string) => (pic.startsWith('//') ? `https:${pic}` : pic));
        expect(dto.bvid).toBe('BV1xx');
        expect(dto.cover).toBe('https://i0.hdslb.com/a.jpg');
        expect(typeof dto.score).toBe('number');
    });
});

describe('DASH 轨挑选', () => {
    const track = (id: number, codecid: number) => ({ baseUrl: `https://cdn/${codecid}-${id}`, id, codecid });

    it('AVC 优先于 AV1 与 HEVC', () => {
        const picked = pickVideoTrack([track(80, 7), track(120, 13), track(116, 12)], 120);
        expect(picked.codecid).toBe(7);
        expect(picked.id).toBe(80);
    });

    it('同一个编码器里取不超过上限的最高档', () => {
        const picked = pickVideoTrack([track(32, 7), track(64, 7), track(80, 7)], 64);
        expect(picked.id).toBe(64);
    });

    it('没给上限内的档位时退回可用的最高档', () => {
        const picked = pickVideoTrack([track(80, 7), track(120, 7)], 32);
        expect(picked.id).toBe(120);
    });

    it('没有可用地址返回 null', () => {
        expect(pickVideoTrack([{ id: 80, codecid: 7 }], 80)).toBeNull();
        expect(pickVideoTrack([], 80)).toBeNull();
    });

    it('清晰度档位映射到 qn，未知档位按 1080p', () => {
        expect(qnOf('4k')).toBe(120);
        expect(qnOf('720p')).toBe(64);
        expect(qnOf('???')).toBe(80);
    });
});

describe('Range 解析', () => {
    it('解析普通区间并夹到文件末尾', () => {
        expect(parseRange('bytes=0-99', 1000)).toEqual({ start: 0, end: 99 });
        expect(parseRange('bytes=900-2000', 1000)).toEqual({ start: 900, end: 999 });
        expect(parseRange('bytes=500-', 1000)).toEqual({ start: 500, end: 999 });
    });

    it('支持「最后 N 字节」', () => {
        expect(parseRange('bytes=-100', 1000)).toEqual({ start: 900, end: 999 });
    });

    it('非法或不以 bytes= 开头的返回 null', () => {
        expect(parseRange('', 1000)).toBeNull();
        expect(parseRange('items=0-1', 1000)).toBeNull();
        expect(parseRange('bytes=900-100', 1000)).toBeNull();
        expect(parseRange('bytes=1000-', 1000)).toBeNull();
    });
});
