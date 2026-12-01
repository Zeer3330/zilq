import { rampGain, scheduleCrossfade, type AutomixDeckChain } from './crossfadeGraph';

// src/services/automix/qualitySwap.ts
// A quality switch is not a song change: the queue, the song's identity and its lyrics stay put,
// and the only thing that changes is which bytes are being decoded at the same position. Doing that
// on one element means `load()` throws the live buffer away, which is the gap the listener hears.
// This module drives the same two-deck hardware an automix blend uses, WITHOUT entering the blend
// state machine: the outgoing deck keeps its src and keeps sounding while the idle deck buffers,
// aligns its clock and fades in on the audio thread.

/** Much shorter than a song blend: this is a seamless swap, not a transition people listen to. */
export const QUALITY_SWAP_SECONDS = 0.22;
/** Give the idle deck this long to have the source and enough bytes to start decoding. */
const BUFFER_TIMEOUT_MS = 3_000;
/** A silent deck still has to be started; do not wait forever for `playing`. */
const PLAY_TIMEOUT_MS = 1_500;
/** `readyState` values, written literally because this module also runs under a Node test runner. */
const HAVE_METADATA = 1;
const HAVE_FUTURE_DATA = 3;

export interface QualitySwapExecution {
    context: AudioContext;
    /** The deck the listener is hearing. Its src and its sound must survive until settle. */
    from: HTMLAudioElement;
    /** The idle deck. Gets the target source, starts silent, then takes over. */
    to: HTMLAudioElement;
    fromChain: AutomixDeckChain;
    toChain: AutomixDeckChain;
    /** The target src. The idle deck is rendered with exactly this string. */
    src: string;
    /** Ask React to render `src` on the idle deck. Returns before the DOM has committed. */
    warm: () => void;
    /** Read the outgoing deck's position at the moment of alignment, not when the swap began. */
    getPosition: () => number;
    /** A pause during preparation cancels the swap; the caller then uses the reload fallback. */
    shouldContinue?: () => boolean;
}

/**
 * Resolves when `predicate` holds, an event says it may have, or the deadline passes. The polling
 * timer is only there to notice a pause promptly: a listener who stops playback mid-swap must not
 * be made to wait out the whole buffer timeout before the fallback runs.
 */
const waitFor = (
    element: HTMLAudioElement,
    events: string[],
    predicate: () => boolean,
    timeoutMs: number,
    shouldContinue: () => boolean,
): Promise<boolean> => new Promise((resolve) => {
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let poll: ReturnType<typeof setInterval> | null = null;
    const check = () => { if (predicate()) finish(true); };
    const finish = (ok: boolean) => {
        if (settled) return;
        settled = true;
        if (timer !== null) clearTimeout(timer);
        if (poll !== null) clearInterval(poll);
        events.forEach(name => element.removeEventListener(name, check));
        resolve(ok);
    };
    if (predicate()) { finish(true); return; }
    events.forEach(name => element.addEventListener(name, check));
    timer = setTimeout(() => finish(false), timeoutMs);
    poll = setInterval(() => { if (!shouldContinue()) finish(false); }, 50);
});

/** `scheduleCrossfade` runs on the audio clock; the main thread only has to wait out its length. */
const waitForFade = (seconds: number): Promise<void> => new Promise((resolve) => {
    setTimeout(resolve, seconds * 1000 + 40);
});

/**
 * Drives one seamless swap. True means the listener's playing deck is now `to` (the caller settles
 * that switch), the fade has run on the audio clock, and `from` can be paused. False means nothing
 * was committed and the caller must use the reload path; on a late failure the two fades are put
 * back into a defined state first, because a deck left at zero gain is unrecoverable by the user.
 */
export const executeQualitySwap = async ({
    context,
    from,
    to,
    fromChain,
    toChain,
    src,
    warm,
    getPosition,
    shouldContinue,
}: QualitySwapExecution): Promise<boolean> => {
    const alive = () => shouldContinue?.() ?? true;
    try {
        // The idle deck is at unity after every ordinary song settle. Mute it BEFORE asking for
        // playback, and make sure the deck being left is at unity - its fade may still be coming
        // down from the tail of a cancelled blend.
        rampGain(context, toChain.fade, 0, 0);
        rampGain(context, fromChain.fade, 1, 0);
        if (!alive()) return false;

        warm();
        // A swap exists to replace the audio under a song that is still sounding. If the outgoing
        // deck stopped between the address being fetched and here, the reload fallback is the
        // honest path - a silent crossfade into a paused song is just a pause with extra steps.
        if (from.paused) return false;

        // `warm()` only schedules a React commit; the element cannot be trusted until its own src
        // says the target string and it has real bytes. Checking the string matters: an old buffer
        // from a previous song would otherwise be aligned and faded in as if it were the new level.
        const buffered = await waitFor(
            to,
            ['canplay', 'canplaythrough', 'loadeddata'],
            () => to.getAttribute('src') === src && to.readyState >= HAVE_FUTURE_DATA,
            BUFFER_TIMEOUT_MS,
            alive,
        );
        if (!buffered || !alive()) return false;

        // Same position, not `inStart`: this is the same song continuing, only at another quality.
        const at = Math.max(0, getPosition());
        if (to.readyState >= HAVE_METADATA) to.currentTime = at;

        // Decode must actually be running before the fade starts, or the incoming half of the curve
        // ramps up silence. The deck is silent, so no sound leaks during this head start.
        const started = await Promise.race([
            to.play().then(() => true, () => false),
            waitFor(
                to,
                ['playing', 'timeupdate'],
                () => !to.paused && to.currentTime >= at - 0.1,
                PLAY_TIMEOUT_MS,
                alive,
            ),
        ]);
        if (!started || !alive()) return false;

        if (!scheduleCrossfade(context, fromChain.fade, toChain.fade, QUALITY_SWAP_SECONDS)) return false;
        await waitForFade(QUALITY_SWAP_SECONDS);
        return alive();
    } catch {
        return false;
    }
};

/**
 * Restores both decks to a defined state after a failed or cancelled swap. Also used by the caller
 * after `executeQualitySwap` returns false, whether it failed before or during the fade.
 */
export const abortQualitySwap = (
    context: AudioContext,
    fromChain: AutomixDeckChain,
    toChain: AutomixDeckChain,
    to: HTMLAudioElement,
) => {
    rampGain(context, fromChain.fade, 1, 0.03);
    rampGain(context, toChain.fade, 0, 0.03);
    to.pause();
};
