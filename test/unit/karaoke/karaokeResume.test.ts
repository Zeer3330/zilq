import { describe, expect, it } from 'vitest';

import type { SongResult } from '../../../src/types';
import { rememberResumePoint, requestResumePoint, takeResumePoint } from '../../../src/karaoke/karaokeResume';

// test/unit/karaoke/karaokeResume.test.ts
// 进 K 歌前的位置备忘：只有结算流程的退出才回放这个位置；换过歌的旧秒数不能拿去跳新歌。

const song = (providerId: string, id: string): SongResult => ({
    id,
    name: id,
    artists: [],
    album: { id: 0, name: '' },
    durationMs: 200_000,
    sourceRef: { kind: 'online', providerId, mediaId: id },
} as unknown as SongResult);

const first = song('netease', '1001');
const second = song('netease', '1002');

describe('K 歌退出后的续播位置', () => {
    it('记下并请求后，取走拿到同一个位置，且只给一次', () => {
        rememberResumePoint(first, 42.5);
        requestResumePoint();
        expect(takeResumePoint(first)).toEqual({ song: first, timeSec: 42.5 });
        expect(takeResumePoint(first)).toBeNull();
    });

    it('中途退场（没请求）不回溯，备忘随即丢掉', () => {
        rememberResumePoint(first, 42.5);
        expect(takeResumePoint(first)).toBeNull();
        requestResumePoint();
        expect(takeResumePoint(first)).toBeNull();
    });

    it('会话里换了歌：旧歌的秒数不跳新歌', () => {
        rememberResumePoint(first, 42.5);
        requestResumePoint();
        expect(takeResumePoint(second)).toBeNull();
    });

    it('记的时候没有歌，就没有可回的位置', () => {
        rememberResumePoint(null, 42.5);
        requestResumePoint();
        expect(takeResumePoint(null)).toBeNull();
    });

    it('每次进场都重新记：上一场残留的请求不会带进下一场', () => {
        rememberResumePoint(first, 10);
        requestResumePoint();
        rememberResumePoint(second, 90);
        expect(takeResumePoint(second)).toBeNull();
    });
});
