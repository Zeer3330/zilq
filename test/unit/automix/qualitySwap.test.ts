import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { abortQualitySwap, executeQualitySwap, QUALITY_SWAP_SECONDS } from '@/services/automix/qualitySwap';
import { createFakeChain, createFakeContext, lastCurve, type FakeDeckChain } from './fakeAudioGraph';

// test/unit/automix/qualitySwap.test.ts
// The listener never hears a `load()` in the seamless path. These tests pin the order of events
// that makes that true: mute the idle deck, wait for the REAL target bytes, align clocks, start the
// silent deck, then schedule the crossfade on the audio clock.

type FakeElementControl = {
    element: HTMLAudioElement;
    setSrc: (src: string) => void;
    setReadyState: (state: number) => void;
    fire: (event: string) => void;
    play: ReturnType<typeof vi.fn>;
    pause: ReturnType<typeof vi.fn>;
};

const fakeElement = (src: string, currentTime: number, readyState = 3, playing = false): FakeElementControl => {
    let heldSrc = src;
    let heldState = readyState;
    const listeners = new Map<string, Set<() => void>>();
    const play = vi.fn(() => {
        control.paused = false;
        return Promise.resolve();
    });
    const pause = vi.fn(() => { control.paused = true; });
    const control = {
        currentTime,
        paused: !playing,
        get readyState() { return heldState; },
        getAttribute: (name: string) => name === 'src' ? heldSrc : null,
        addEventListener: (name: string, listener: () => void) => {
            const set = listeners.get(name) ?? new Set();
            set.add(listener);
            listeners.set(name, set);
        },
        removeEventListener: (name: string, listener: () => void) => {
            listeners.get(name)?.delete(listener);
        },
        play,
        pause,
    };
    return {
        element: control as unknown as HTMLAudioElement,
        setSrc: (next) => { heldSrc = next; },
        setReadyState: (next) => { heldState = next; },
        fire: (event) => { [...(listeners.get(event) ?? [])].forEach(listener => listener()); },
        play,
        pause,
    };
};

const setup = (targetSrc = 'target-src') => {
    const context = createFakeContext(0);
    const fromChain: FakeDeckChain = createFakeChain();
    const toChain: FakeDeckChain = createFakeChain();
    const from = fakeElement('old-src', 42, 3, true);
    const to = fakeElement(targetSrc, 0);
    const warm = vi.fn(() => { /* the test element already holds the target src */ });
    return { context, fromChain, toChain, from, to, warm, targetSrc };
};

const settleAllTimers = async (ms: number) => {
    await vi.advanceTimersByTimeAsync(ms);
};

describe('quality swap (seamless handover)', () => {
    beforeEach(() => { vi.useFakeTimers(); });
    afterEach(() => { vi.useRealTimers(); });

    it('aligns the idle deck and fades it in without ever pausing the outgoing one', async () => {
        const { context, fromChain, toChain, from, to, warm, targetSrc } = setup();
        const promise = executeQualitySwap({
            context,
            from: from.element,
            to: to.element,
            fromChain,
            toChain,
            src: targetSrc,
            warm,
            getPosition: () => from.element.currentTime,
        });
        await settleAllTimers(QUALITY_SWAP_SECONDS * 1000 + 100);
        expect(await promise).toBe(true);

        expect(warm).toHaveBeenCalledTimes(1);
        expect(to.element.currentTime).toBe(42);
        expect(to.play).toHaveBeenCalledTimes(1);
        expect(from.pause).not.toHaveBeenCalled();
        expect(lastCurve(fromChain.fadeNode)).not.toBeNull();
        expect(lastCurve(toChain.fadeNode)).not.toBeNull();
    });

    it('gives up when the idle deck never buffers the exact target source', async () => {
        const { context, fromChain, toChain, from, to, warm, targetSrc } = setup();
        to.setReadyState(1); // metadata only, no decodable bytes
        const promise = executeQualitySwap({
            context,
            from: from.element,
            to: to.element,
            fromChain,
            toChain,
            src: targetSrc,
            warm,
            getPosition: () => from.element.currentTime,
        });
        await settleAllTimers(3_100);
        expect(await promise).toBe(false);
        expect(to.play).not.toHaveBeenCalled();
        expect(lastCurve(fromChain.fadeNode)).toBeNull();
    });

    it('fails back when the idle deck cannot start', async () => {
        const { context, fromChain, toChain, from, to, warm, targetSrc } = setup();
        to.play.mockImplementation(() => Promise.reject(new Error('decode failed')));
        const promise = executeQualitySwap({
            context,
            from: from.element,
            to: to.element,
            fromChain,
            toChain,
            src: targetSrc,
            warm,
            getPosition: () => from.element.currentTime,
        });
        await settleAllTimers(3_100);
        expect(await promise).toBe(false);
        expect(lastCurve(toChain.fadeNode)).toBeNull();
        // The mute that prepared the idle deck is undone by the caller's abort, not left behind.
        abortQualitySwap(context, fromChain, toChain, to.element);
        expect(fromChain.fadeNode.events.some(event => event.type === 'set' && event.value === 1)).toBe(true);
        expect(to.pause).toHaveBeenCalled();
    });

    it('cancels promptly on a pause during preparation instead of waiting out the buffer timeout', async () => {
        const { context, fromChain, toChain, from, to, warm, targetSrc } = setup();
        to.setReadyState(1);
        const promise = executeQualitySwap({
            context,
            from: from.element,
            to: to.element,
            fromChain,
            toChain,
            src: targetSrc,
            warm,
            getPosition: () => from.element.currentTime,
            shouldContinue: () => false,
        });
        await settleAllTimers(200);
        expect(await promise).toBe(false);
        expect(to.play).not.toHaveBeenCalled();
    });
});
