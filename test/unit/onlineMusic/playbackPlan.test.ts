// @vitest-environment node
import { describe, expect, it } from 'vitest';
import type { SongResult } from '@/types';
import { getAudioCarrier, withAudioCarrier } from '@/utils/appPlaybackGuards';
import { planPlayback, type PlaybackPlanDeps } from '@/services/onlineMusic/playbackPlan';

// test/unit/onlineMusic/playbackPlan.test.ts
// 「这次能问谁」只由这一个函数回答：播放失败自动换载体、命令面板、下载、预取读的都是它。
// 这里锁住三条：不是在线歌就没有别的音源、下载只走洛雪、有载体时「出声方」跟着载体走。

const onlineSong = (providerId: string, id: string): SongResult => ({
    id,
    name: 'A Song',
    artists: [{ id: 'a', name: 'Artist' }],
    album: { id: 'al', name: 'Album' },
    durationMs: 200_000,
    sourceRef: { kind: 'online', providerId, mediaId: id },
});

const deps = (sources: string[]): PlaybackPlanDeps => ({ listCarrierSources: () => sources });

describe('who to ask for this song', () => {
    it('offers every declared source for a normal play and for a manual switch', () => {
        const song = onlineSong('netease', '1');
        expect(planPlayback(song, 'play', deps(['lxmusic', 'backup'])).carrierSources).toEqual(['lxmusic', 'backup']);
        expect(planPlayback(song, 'manual-carrier', deps(['lxmusic', 'backup'])).carrierSources).toEqual(['lxmusic', 'backup']);
        expect(planPlayback(song, 'quality', deps(['lxmusic'])).carrierSources).toEqual(['lxmusic']);
    });

    it('has nothing to offer for a song that is not an online one, or for lyrics', () => {
        const local: SongResult = { id: 'x', name: 'File', artists: [], album: { id: 'a', name: '' }, durationMs: 1, sourceRef: { kind: 'local', mediaId: 'x' } };
        expect(planPlayback(local, 'play', deps(['lxmusic'])).carrierSources).toEqual([]);
        expect(planPlayback(local, 'play', deps(['lxmusic'])).identityProviderId).toBeNull();
        expect(planPlayback(null, 'play', deps(['lxmusic'])).carrierSources).toEqual([]);
        // 歌词有自己的路由（lxOfficialLyrics），不走载体。
        expect(planPlayback(onlineSong('netease', '1'), 'lyrics', deps(['lxmusic'])).carrierSources).toEqual([]);
    });

    it('keeps downloads on the source that can hand over a file, and only for songs it can take', () => {
        // 下载要的是能落盘的一份：只走洛雪。
        expect(planPlayback(onlineSong('netease', '1'), 'download', deps(['qq', 'lxmusic'])).carrierSources).toEqual(['lxmusic']);
        expect(planPlayback(onlineSong('kugou', 'hash'), 'prefetch', deps(['qq', 'lxmusic'])).carrierSources).toEqual(['lxmusic']);
        // 身份方本来就没法下载的音源（不在三家官方 + 洛雪里）：连洛雪这条路也不给。
        expect(planPlayback(onlineSong('spotify', 'sp'), 'download', deps(['lxmusic'])).carrierSources).toEqual([]);
    });
});

describe('which source actually sounds', () => {
    it('follows the carrier once one is set', () => {
        const song = onlineSong('netease', '1');
        const carried = withAudioCarrier(song, onlineSong('lxmusic', 'wy:1'));
        // 身份仍是网易云，出声是洛雪：音质页、预取都要按出声方。
        expect(planPlayback(carried, 'play', deps(['lxmusic'])).identityProviderId).toBe('netease');
        expect(planPlayback(carried, 'play', deps(['lxmusic'])).soundingProviderId).toBe('lxmusic');
        expect(planPlayback(song, 'play', deps(['lxmusic'])).soundingProviderId).toBe('netease');
    });
});

describe('the identity a source song plays as', () => {
    const HASH = 'b3a52a7a958bf0aed0ebfba2e9a818b7';

    it('wraps a source song into the platform’s own identity, keeping the source as its carrier', () => {
        // 洛雪歌（kg:hash）→ 身份是酷狗那首，声音仍从洛雪出。
        // 以前这条包装只在「当前登录的不是酷狗」时才做，于是同一个文件在红心/历史里会有两个身份。
        const lx = onlineSong('lxmusic', `kg:${HASH}`);
        const plan = planPlayback(lx, 'play', deps(['lxmusic']));
        expect(plan.identityProviderId).toBe('kugou');
        expect(plan.identity.id).toBe(HASH);
        expect(getAudioCarrier(plan.identity)?.id).toBe(`kg:${HASH}`);
        expect(plan.soundingProviderId).toBe('lxmusic');
    });

    it('leaves sources it cannot map, and downloads, unwrapped', () => {
        // 酷我没有内置音源：保持洛雪身份。
        const kuwo = onlineSong('lxmusic', 'kw:123456');
        expect(planPlayback(kuwo, 'play', deps(['lxmusic'])).identity).toBe(kuwo);
        // 下载要按平台去问文件，身份不做包装。
        const lx = onlineSong('lxmusic', `kg:${HASH}`);
        expect(planPlayback(lx, 'download', deps(['lxmusic'])).identity).toBe(lx);
    });
});
