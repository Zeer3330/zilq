import { describe, expect, it } from 'vitest';
import { BILI_SOURCE, candidatesOf, mvIdOf, parseMvId, qualityHeightOf } from '../../../src/videoBackground/mvSources';

// test/unit/videoBackground/mvSources.test.ts
// 挑片面板来源 id 的规则：老 pin 是裸 BV，新 pin 带来源前缀；画质档位是高度上限。

describe('MV source ids', () => {
    it('reads a bare BV as B station, for pins saved before there were several sources', () => {
        expect(parseMvId('BV1xx411c7mD')).toEqual({ source: BILI_SOURCE, id: 'BV1xx411c7mD' });
    });

    it('round-trips a source-qualified id', () => {
        const id = mvIdOf('kugou', 'ABC123');
        expect(id).toBe('kugou:ABC123');
        expect(parseMvId(id)).toEqual({ source: 'kugou', id: 'ABC123' });
    });

    it('keeps an id that contains a colon after the source', () => {
        expect(parseMvId('qq:vid:part')).toEqual({ source: 'qq', id: 'vid:part' });
    });

    it('maps every quality tier to a height ceiling', () => {
        expect(qualityHeightOf('480p')).toBe(480);
        expect(qualityHeightOf('720p')).toBe(720);
        expect(qualityHeightOf('1080p')).toBe(1080);
        expect(qualityHeightOf('1080p60')).toBe(1080);
        expect(qualityHeightOf('4k')).toBe(2160);
    });

    it('turns an omni MV into a picker candidate with its source and seconds', () => {
        const [candidate] = candidatesOf('netease', [{
            providerId: 'netease',
            id: '10873813',
            title: '如果',
            artists: ['弦子'],
            coverUrl: 'https://example.test/cover.jpg',
            durationMs: 265000,
            playCount: 100,
        }], { title: '如果', artist: '弦子', durationMs: 265000, ignoreCase: true });
        expect(candidate).toMatchObject({
            bvid: 'netease:10873813',
            source: 'netease',
            title: '如果',
            author: '弦子',
            durationSec: 265,
        });
        expect(candidate.nameHit).toBe(true);
        expect(candidate.artistHit).toBe(true);
        expect(candidate.score).toBeGreaterThan(90);
    });

    it('ranks official MV above cover and unrelated same-name songs', () => {
        const candidates = candidatesOf('kugou', [
            { providerId: 'kugou', id: 'cover', title: '如果（伴奏MV）', artists: ['某伴奏'], durationMs: 195000 },
            { providerId: 'kugou', id: 'other', title: '如果', artists: ['李代沫'], durationMs: 237000 },
            { providerId: 'kugou', id: 'official', title: '如果 What if I said', artists: ['鹿晗'], durationMs: 212000, playCount: 100000 },
        ], { title: '如果', artist: '鹿晗', durationMs: 212000, ignoreCase: true });
        expect(candidates.map(candidate => candidate.bvid)).toEqual(['kugou:official', 'kugou:other', 'kugou:cover']);
        expect(candidates[0].nameHit).toBe(true);
        expect(candidates[0].artistSource).toBe('uploader');
        expect(candidates[2].score).toBeLessThan(candidates[0].score);
    });
});
