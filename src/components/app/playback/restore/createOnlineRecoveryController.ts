import type { MutableRefObject, RefObject } from 'react';
import { applyOnlineAudioSourceMetadata } from '../../../../services/onlinePlayback';
import type { SongResult } from '../../../../types';
import type { AudioQualityPreference } from '../../../../types/onlineMusic';
import {
    getOnlineProviderIdForSong,
    getPlaybackSongKey,
    isLocalPlaybackSong,
    isNavidromePlaybackSong,
    isSamePlaybackSong,
    isStagePlaybackSong,
    replacePlaybackSongWhereQueued,
} from '../../../../utils/appPlaybackGuards';
import { setAudioSrc, setCurrentSong, setPlayQueue, usePlaybackStore } from '../../../../stores/usePlaybackStore';
import { askedSongKeyRef, startOfAskedSong } from '../currentSong';
import { loadOnlineSongAudio } from '../source/songAudioSource';
import { onlineFailureOf, type OnlineFailure } from '../../../../services/onlineMusic/failure/onlineFailureCase';
import { omni } from '../../../../services/onlineMusic/omni';

// src/components/app/playback/restore/createOnlineRecoveryController.ts

// How long the visible clock is held still across a quality switch's src swap. The deck's
// `loadedmetadata` clears it as soon as it seeks back to the saved position; this is only the
// ceiling for the case where that event never comes (bad address, deck torn down), so a dropped
// event cannot leave the progress bar and lyrics frozen for good.
const QUALITY_SWITCH_CLOCK_FREEZE_CEILING_MS = 5000;

// What asking for the song's address again came to. `failure` is there where the address was asked
// for and could not be had: it says why, where the media error alone would not. `stale`: the song
// changed, or started again, while its address was asked for: nothing is to be done with the answer.
// `level`: the quality level the new address was handed out at (what the deck will actually play);
// the quality tab lights that one, so a provider that served a lower level than asked tells the truth.
export type OnlineRecovery =
    | { recovered: true; level?: AudioQualityPreference }
    | { recovered: false; stale?: true; failure?: OnlineFailure };

export interface OnlineRecoveryOptions {
    failedSrc?: string | null;
    resumeAt?: number;
    autoplay: boolean;
    // Asked again when the address has come: a pause pressed while it was asked for stands.
    shouldAutoplay?: () => boolean;
    // A retry the listener asked for: the same file may be asked for once more.
    force?: boolean;
    // The media cache's copy is the one that failed to play: the platform is asked, not the cache.
    bypassMediaCache?: boolean;
    // Ask for a specific quality instead of the one this controller was built with. Used when the
    // quality tab changes the level: the store already holds the new preference, but this closure
    // still has the old one, so the new address must be asked with the level the caller just chose.
    audioQualityOverride?: AudioQualityPreference;
    // Ask for the address of this song instead of the controller's `currentSong`: the same song with
    // another audio carrier (the source that just failed had no copy of it). The identity is the same,
    // so the queue, the heart and the progress are untouched - only the source that sounds changes.
    songOverride?: SongResult;
    // A quality-tab switch: the deck reloads under a still-sounding song. Freeze the visible clock
    // from the src swap until the deck reports its metadata at the resumed position, so the lyric
    // animation does not bounce to zero and back. Ordinary recoveries (TTL, media error) leave the
    // clock alone.
    freezeClockOnSwap?: boolean;
    // A quality switch can hand the new address to the idle deck and crossfade into it instead of
    // reloading the sounding deck. Returns true when that handover committed; the controller then
    // leaves `audioSrc` alone. False (or absent) keeps the phase-1 reload path below.
    onQualitySwapReady?: (audioSrc: string) => Promise<boolean>;
}

type RecoveryControllerParams = {
    audioQuality: AudioQualityPreference;
    currentSong: SongResult | null;
    audioSrc: string | null;
    audioRef: RefObject<HTMLAudioElement | null>;
    blobUrlRef: MutableRefObject<string | null>;
    shouldAutoPlayRef: MutableRefObject<boolean>;
    pendingResumeTimeRef: MutableRefObject<number | null>;
    // Optional so a checker constructing a controller by hand does not have to know about the
    // deck's clock hold; the App always passes it.
    qualitySwitchFreezeUntilRef?: MutableRefObject<number>;
    // The recoveries in flight, one per start of a song (its key and `startOfAskedSong`): one for a
    // start never answers for another, also when the same song was started again.
    onlinePlaybackRecoveryRef: MutableRefObject<Map<string, Promise<OnlineRecovery>>>;
    lastAudioRecoverySourceRef: MutableRefObject<string | null>;
    currentOnlineAudioUrlFetchedAtRef: MutableRefObject<number | null>;
    persistLastPlaybackCache: (song: SongResult | null, queue: SongResult[]) => Promise<void>;
    onlineAudioUrlTtlMs: number;
    onlineAudioUrlRefreshBufferMs: number;
};

// Provider stream URLs carry a per-request token in the query (QQ mints a fresh `vkey`/`guid`
// every call), so comparing whole URLs never matches and the error -> refresh -> error cycle
// runs unbounded. The origin+path identifies the media file itself, which is what "we already
// refreshed this and it still failed" actually means. Cleared again once playback succeeds.
export const getOnlineRecoveryKey = (src: string | null | undefined): string | null => {
    if (!src) {
        return null;
    }

    try {
        const parsedUrl = new URL(src);
        // A source mod's `_media` address that is made anew for every request carries its one-time key in `once`
        // (api.media.serve): the rest of the address names the file.
        if (parsedUrl.protocol === 'folia-mod:' && parsedUrl.searchParams.has('once')) {
            parsedUrl.searchParams.delete('once');
            return parsedUrl.href;
        }
        // Only remote streams carry a token in the query; blob: and friends have no meaningful origin.
        if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
            return src;
        }
        return `${parsedUrl.origin}${parsedUrl.pathname}`;
    } catch {
        return src;
    }
};

// Creates online-stream refresh and recovery helpers without tying them to a React hook.
export const createOnlineRecoveryController = ({
    audioQuality,
    currentSong,
    audioSrc,
    audioRef,
    blobUrlRef,
    shouldAutoPlayRef,
    pendingResumeTimeRef,
    qualitySwitchFreezeUntilRef,
    onlinePlaybackRecoveryRef,
    lastAudioRecoverySourceRef,
    currentOnlineAudioUrlFetchedAtRef,
    persistLastPlaybackCache,
    onlineAudioUrlTtlMs,
    onlineAudioUrlRefreshBufferMs,
}: RecoveryControllerParams) => {
    const shouldRefreshCurrentOnlineAudioSource = () => {
        if (!currentSong || isLocalPlaybackSong(currentSong) || isNavidromePlaybackSong(currentSong) || isStagePlaybackSong(currentSong)) {
            return false;
        }

        if (!audioSrc || audioSrc.startsWith('blob:')) {
            return false;
        }

        const fetchedAt = currentOnlineAudioUrlFetchedAtRef.current;
        if (!fetchedAt) {
            return false;
        }

        return Date.now() - fetchedAt >= onlineAudioUrlTtlMs - onlineAudioUrlRefreshBufferMs;
    };

    // Asks for a fresh address for the current online song. What a failure means is the caller's to
    // decide; a failure never touches the queue or the cache.
    const recoverOnlinePlaybackSource = async ({
        failedSrc,
        resumeAt,
        autoplay,
        shouldAutoplay,
        force = false,
        bypassMediaCache = false,
        audioQualityOverride,
        songOverride,
        freezeClockOnSwap = false,
        onQualitySwapReady,
    }: OnlineRecoveryOptions): Promise<OnlineRecovery> => {
        // 换载体时问的是「同一首歌、另一个音源」：身份（key/队列/红心）不变，只有出声方变了。
        const song = songOverride ?? currentSong;
        const audioElement = audioRef.current;

        if (!song || !audioElement || isLocalPlaybackSong(song) || isNavidromePlaybackSong(song) || isStagePlaybackSong(song)) {
            return { recovered: false };
        }

        const normalizedFailedSrc = getOnlineRecoveryKey(failedSrc || audioElement.currentSrc || audioSrc || null);
        if (!force && normalizedFailedSrc && lastAudioRecoverySourceRef.current === normalizedFailedSrc) {
            return { recovered: false };
        }

        const songKey = getPlaybackSongKey(song);
        const start = startOfAskedSong();
        // 音质档也要进 key：快速连点两档时它们是两次不同的取址，不能共用同一个 in-flight Promise
        // （否则后一次的刷新跟着前一次走，最后显示的和选中的对不上）。
        const recoveryKey = `${songKey}#${start}#${audioQualityOverride ?? audioQuality}`;
        const pendingRecovery = onlinePlaybackRecoveryRef.current.get(recoveryKey);
        if (pendingRecovery) {
            return pendingRecovery;
        }

        const recoveryTask = (async (): Promise<OnlineRecovery> => {
            if (normalizedFailedSrc) {
                lastAudioRecoverySourceRef.current = normalizedFailedSrc;
            }

            try {
                const audioResult = await loadOnlineSongAudio(song, audioQualityOverride ?? audioQuality, null, { bypassMediaCache });
                if (askedSongKeyRef.current !== songKey || startOfAskedSong() !== start || !audioRef.current) {
                    if (audioResult.kind === 'ok' && audioResult.blobUrl) {
                        URL.revokeObjectURL(audioResult.blobUrl);
                    }
                    return { recovered: false, stale: true };
                }

                if (audioResult.kind === 'unavailable') {
                    return { recovered: false, failure: audioResult.failure };
                }

                if (blobUrlRef.current && blobUrlRef.current !== audioResult.blobUrl) {
                    URL.revokeObjectURL(blobUrlRef.current);
                    blobUrlRef.current = null;
                }

                if (audioResult.blobUrl) {
                    blobUrlRef.current = audioResult.blobUrl;
                }

                const resolvedSong = applyOnlineAudioSourceMetadata(song, audioResult.replayGain);
                const replayGain = resolvedSong.replayGain;
                if (replayGain) {
                    setCurrentSong(prev => {
                        if (!prev || !isSamePlaybackSong(prev, song)) return prev;
                        return { ...prev, replayGain };
                    });
                    // The queue as it is now: a retry can be pressed long after the error, and the
                    // queue's edits made meanwhile stay.
                    // Only the entry is refreshed with its gain: a song the queue no longer holds (the user
                    // removed it, or a mod replaced the queue) is not put back in front of it.
                    const liveQueue = usePlaybackStore.getState().playQueue;
                    const resolvedQueue = replacePlaybackSongWhereQueued(liveQueue, resolvedSong);
                    if (resolvedQueue) setPlayQueue(resolvedQueue);
                    void persistLastPlaybackCache(
                        resolvedSong,
                        resolvedQueue ?? liveQueue,
                    );
                }

                currentOnlineAudioUrlFetchedAtRef.current = audioResult.fetchedAt;
                // 新地址是哪一档：音质页据此点亮「实际在放的档」，而不是它选的那一档——
                // 音源可能只给到更低的一档（酷狗会静默降档，洛雪 main 也会退档）。
                const level = omni.levelOfAudioSource(audioResult.audioSrc);
                // The seamless path starts the idle deck itself and switches `audioRef` at the end
                // of the fade. Spending the autoplay intent here would press play on that deck a
                // second time, and the saved resume time belongs to the reload path's seek only.
                if (onQualitySwapReady && await onQualitySwapReady(audioResult.audioSrc)) {
                    shouldAutoPlayRef.current = false;
                    return { recovered: true, ...(level ? { level } : {}) };
                }

                pendingResumeTimeRef.current = Math.max(0, resumeAt ?? audioRef.current.currentTime ?? 0);
                // A fresh address must not undo a pause pressed while it was asked for.
                shouldAutoPlayRef.current = autoplay && (shouldAutoplay?.() ?? true);
                // Freeze BEFORE the src lands: the deck resets its clock to 0 the moment the new
                // address is written, and the lyric animation follows that reset. The deck's
                // `loadedmetadata` seeks back to `pendingResumeTime` and releases the freeze.
                if (freezeClockOnSwap && qualitySwitchFreezeUntilRef) {
                    qualitySwitchFreezeUntilRef.current = Date.now() + QUALITY_SWITCH_CLOCK_FREEZE_CEILING_MS;
                }
                setAudioSrc(audioResult.audioSrc);
                return { recovered: true, ...(level ? { level } : {}) };
            } catch (error) {
                console.error('[App] Failed to recover online playback source', error);
                const providerId = getOnlineProviderIdForSong(song) ?? undefined;
                return { recovered: false, failure: onlineFailureOf({ operation: 'audio', providerId }, { error }) };
            } finally {
                onlinePlaybackRecoveryRef.current.delete(recoveryKey);
            }
        })();

        onlinePlaybackRecoveryRef.current.set(recoveryKey, recoveryTask);
        return recoveryTask;
    };

    return {
        shouldRefreshCurrentOnlineAudioSource,
        recoverOnlinePlaybackSource,
    };
};
