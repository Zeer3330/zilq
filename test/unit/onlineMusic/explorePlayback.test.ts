// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SongResult } from '../../../src/types';
import { usePlaybackStore } from '../../../src/stores/usePlaybackStore';
import {
    playNextInQueue,
    playNowInQueue,
    playWholeSection,
    registerExplorePlayback,
} from '../../../src/services/playback/explorePlayback';

// test/unit/onlineMusic/explorePlayback.test.ts
// 探索页歌曲栏的播放桥：只有一条播放队列——整栏插入、下一首播放、插队播放三个入口的语义。

const song = (id: string): SongResult => ({
    id,
    name: `Song ${id}`,
    sourceRef: { kind: 'online', providerId: 'netease', mediaId: id },
} as unknown as SongResult);

describe('playWholeSection', () => {
    it('forwards the whole section to the queue insertion callback', () => {
        const enqueue = vi.fn(() => 0);
        registerExplorePlayback(enqueue, () => {});
        const songs = [song('a'), song('b'), song('c')];
        playWholeSection(songs);
        expect(enqueue).toHaveBeenCalledTimes(1);
        expect(enqueue).toHaveBeenCalledWith(songs);
    });

    it('does nothing for an empty section', () => {
        const enqueue = vi.fn(() => 0);
        registerExplorePlayback(enqueue, () => {});
        playWholeSection([]);
        expect(enqueue).not.toHaveBeenCalled();
    });
});

describe('playNextInQueue', () => {
    beforeEach(() => {
        usePlaybackStore.setState({
            playQueue: [song('a'), song('b'), song('c')],
            currentSong: song('a'),
        });
    });

    it('inserts right after the current song without changing what plays', () => {
        const before = usePlaybackStore.getState().currentSong;
        playNextInQueue(song('x'));
        expect(usePlaybackStore.getState().playQueue.map(s => s.id)).toEqual(['a', 'x', 'b', 'c']);
        expect(usePlaybackStore.getState().currentSong).toBe(before);
    });

    it('ignores the song already playing', () => {
        playNextInQueue(song('a'));
        expect(usePlaybackStore.getState().playQueue.map(s => s.id)).toEqual(['a', 'b', 'c']);
    });
});

describe('playNowInQueue', () => {
    it('delegates to the registered add-and-play callback', () => {
        const addAndPlay = vi.fn();
        registerExplorePlayback(() => 0, addAndPlay);
        const item = song('a');
        playNowInQueue(item);
        expect(addAndPlay).toHaveBeenCalledTimes(1);
        expect(addAndPlay).toHaveBeenCalledWith(item);
    });

    it('does not play an unavailable song', () => {
        const addAndPlay = vi.fn();
        registerExplorePlayback(() => 0, addAndPlay);
        playNowInQueue({ ...song('a'), unavailable: true } as SongResult);
        expect(addAndPlay).not.toHaveBeenCalled();
    });
});
