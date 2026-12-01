import { describe, expect, it } from 'vitest';
import { isAudioMediaType } from '../../../sources/lxmusic/main/mediaType.ts';

// sources/lxmusic/main 的签发前探测按 content-type 判断一个地址是不是真能出声。
// 取不到的歌有的平台回网页（200 text/html），只看状态码会把它当成音频签出去，播放器拿到就是
// MEDIA_ERR_SRC_NOT_SUPPORTED。这里锁住这套判定，别让网页/JSON 之类被当成媒体放行。
describe('lxmusic audio probe media type', () => {
    it('accepts audio and video containers and untyped binary', () => {
        expect(isAudioMediaType('audio/mpeg')).toBe(true);
        expect(isAudioMediaType('audio/mp4; charset=binary')).toBe(true);
        expect(isAudioMediaType('audio/flac')).toBe(true);
        expect(isAudioMediaType('video/mp4')).toBe(true);
        expect(isAudioMediaType('application/octet-stream')).toBe(true);
        expect(isAudioMediaType('application/ogg')).toBe(true);
        expect(isAudioMediaType('')).toBe(true); // 没标类型的二进制也认
    });

    it('rejects the non-audio answers a dead source usually returns', () => {
        expect(isAudioMediaType('text/html')).toBe(false);
        expect(isAudioMediaType('text/html; charset=utf-8')).toBe(false);
        expect(isAudioMediaType('application/json')).toBe(false);
        expect(isAudioMediaType('text/plain')).toBe(false);
        expect(isAudioMediaType('image/jpeg')).toBe(false);
    });

    it('is case and whitespace insensitive', () => {
        expect(isAudioMediaType(' Audio/MPEG ')).toBe(true);
        expect(isAudioMediaType('APPLICATION/JSON')).toBe(false);
    });
});
