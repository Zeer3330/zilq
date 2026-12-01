import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SongResult } from '../../../src/types';

const mockEnter = vi.hoisted(() => vi.fn());
vi.mock('@/karaoke/useKaraokeStore', () => ({
    useKaraokeStore: { getState: () => ({ enterKaraoke: mockEnter }) },
}));

import { playKaraokeSong, registerKaraokePlayPort } from '../../../src/karaoke/karaokePlayPort';

describe('K 歌播放口', () => {
    beforeEach(() => {
        mockEnter.mockClear();
        registerKaraokePlayPort(null);
    });

    it('没登记播放器时返回 false，不偷偷改 store', async () => {
        expect(await playKaraokeSong({} as SongResult)).toBe(false);
        expect(mockEnter).not.toHaveBeenCalled();
    });

    it('唱：先载入再进会话；播：只载入', async () => {
        const order: string[] = [];
        const unregister = registerKaraokePlayPort(async () => { order.push('play'); });
        await playKaraokeSong({} as SongResult);
        expect(order).toEqual(['play']);
        expect(mockEnter).toHaveBeenCalledTimes(1);
        await playKaraokeSong({} as SongResult, false);
        expect(order).toEqual(['play', 'play']);
        expect(mockEnter).toHaveBeenCalledTimes(1);
        unregister();
        expect(await playKaraokeSong({} as SongResult)).toBe(false);
    });
});
