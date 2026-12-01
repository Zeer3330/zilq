import { describe, expect, it, vi } from 'vitest';
import { probeSampleFor } from '../../../sources/lxmusic/main/probeSamples';

// 样歌必须是脚本认识的洛雪歌：平台前缀 id + sourceRef.providerData.platform。
// 只有裸 id 时脚本会答 "not a song of this source"，探测全失败，但真实下载却是好的。

describe('probe samples', () => {
    it.for(['kg', 'tx', 'wy'] as const)('builds a complete lxmusic song for %s', async (platform) => {
        const song = await probeSampleFor(platform, vi.fn()) as {
            id: string; artists: Array<{ name: string }>;
            sourceRef?: { providerId: string; mediaId: string; providerData?: { platform: string } };
        };
        expect(song.id.startsWith(`${platform}:`)).toBe(true);
        expect(song.sourceRef?.providerId).toBe('lxmusic');
        expect(song.sourceRef?.mediaId).toBe(song.id);
        expect(song.sourceRef?.providerData?.platform).toBe(platform);
        expect(song.artists[0]?.name).toBe('极光类型');
    });

    it('uses the fallback for platforms without a fixed id', async () => {
        const fallback = vi.fn(async () => null);
        await probeSampleFor('kw', fallback);
        expect(fallback).toHaveBeenCalledOnce();
    });
});
