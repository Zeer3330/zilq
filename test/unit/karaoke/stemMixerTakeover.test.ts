// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';

import { STEM_MIXER_STEMS, useStemMixerStore } from '@/stores/useStemMixerStore';
import { useKaraokeStore } from '@/karaoke/useKaraokeStore';

// test/unit/karaoke/stemMixerTakeover.test.ts
// K 歌借用分轨调音台时不能写用户自己的设置：会话里把调音台开成「伴奏 + 人声 0」只是在内存里，
// 退出整份还原。以前这两步直接落盘，只要有一次会话没走到 exitKaraoke（结算卡点 ×、关窗、崩溃、
// 热重载），用户的调音台就被永久留成伴奏 —— 表现为退出 K 歌后放歌没有原唱。

const storedGains = () => localStorage.getItem('folia_stem_mixer_gains');
const storedEnabled = () => localStorage.getItem('folia_stem_mixer_enabled');
const gainsOf = () => [...useStemMixerStore.getState().stemMixerGains];

/** 用户自己的调音台：关着、四轨都是 1.0。 */
const primeUserSettings = () => {
    const mixer = useStemMixerStore.getState();
    STEM_MIXER_STEMS.forEach(stem => mixer.handleSetStemMixerGain(stem, 1));
    mixer.handleToggleStemMixer(false);
    mixer.handleCommitStemMixerGains();
};

describe('K 歌接管分轨调音台', () => {
    // 每个用例都从「不在会话里」开始：上一例可能故意停在会话中（模拟被打断）。
    beforeEach(() => {
        if (useKaraokeStore.getState().karaokeActive) useKaraokeStore.getState().exitKaraoke();
        primeUserSettings();
    });

    it('进场只改内存：存储里仍是用户自己的开关与强度', () => {
        const before = { gains: storedGains(), enabled: storedEnabled() };

        useKaraokeStore.getState().enterKaraoke();

        expect(useKaraokeStore.getState().karaokeActive).toBe(true);
        expect(gainsOf()).toEqual([1, 1, 1, 0]);
        expect(useStemMixerStore.getState().stemMixerEnabled).toBe(true);
        expect(storedGains()).toBe(before.gains);
        expect(storedEnabled()).toBe(before.enabled);
    });

    it('会话里调原唱 / 伴奏滑杆也不落盘', () => {
        useKaraokeStore.getState().enterKaraoke();
        const mixer = useStemMixerStore.getState();
        const before = { gains: storedGains(), enabled: storedEnabled() };

        mixer.handleSetStemMixerGain('vocals', 0.5);
        mixer.handleSetStemMixerGain('drums', 0);

        expect(storedGains()).toBe(before.gains);
        expect(storedEnabled()).toBe(before.enabled);
    });

    it('退出把开关与四轨强度整份还回去', () => {
        useKaraokeStore.getState().enterKaraoke();
        useStemMixerStore.getState().handleSetStemMixerGain('vocals', 0.5);

        useKaraokeStore.getState().exitKaraoke();

        expect(useKaraokeStore.getState().karaokeActive).toBe(false);
        expect(useStemMixerStore.getState().stemMixerEnabled).toBe(false);
        expect(gainsOf()).toEqual([1, 1, 1, 1]);
    });

    it('会话被打断（没有 exitKaraoke）也不会改坏存储', () => {
        const before = { gains: storedGains(), enabled: storedEnabled() };

        useKaraokeStore.getState().enterKaraoke();

        // 关窗 / 崩溃：内存里的会话状态没了，重新进一次会话照着存储读回来。
        expect(storedGains()).toBe(before.gains);
        expect(storedEnabled()).toBe(before.enabled);
    });
});
