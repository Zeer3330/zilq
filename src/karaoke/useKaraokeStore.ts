import { create } from 'zustand';

import { STEM_MIXER_STEMS, useStemMixerStore, type StemMixerGains } from '../stores/useStemMixerStore';
import { useAutomixSettingsStore } from '../stores/useAutomixSettingsStore';
import { useVideoBackgroundStore } from '../videoBackground/videoBackgroundStore';
import { currentTime } from '../stores/motionSignals';
import { selectDisplaySong, usePlaybackStore } from '../stores/usePlaybackStore';
import { rememberResumePoint, requestResumePoint } from './karaokeResume';
import { rememberKaraokeSong } from './karaokeRecent';
import { guideGainOfPercent, useKaraokeSettingsStore } from './karaokeSettingsStore';
import { useKaraokeStageStore } from './karaokeStageStore';
import { useKaraokeTakeStore } from './karaokeTake';

// src/karaoke/useKaraokeStore.ts
// K 歌会话：开着的时候分轨调音台被临时接管成人声 = 0（`karaoke` 预设），关掉时把用户原来的设置还回去。
//
// 为什么接管调音台而不是自己再起一条音频链：伴奏本来就是 htdemucs 的「原曲 − 人声」，调音台已经把这件事
// 做完了（四轨混音、跟播放头对齐、换歌、跳转、失败回退全在里面）。K 歌要做的只是把那条链调成人声 0，
// 再在没有分轨时让 worklet 对原曲做中置抵消（B 档）。另起一条链会跟它们抢 GPU 和播放头。
//
// 自动混音（automix）与分轨调音台互斥（useStemMixer.ts 的 block 判断），开着 automix 时点 K 歌只会看到
// 「互斥」——所以进 K 歌时把它临时关掉，退出时再打开：点麦克风就是要唱，不该让人先去设置里关一个开关。
//
// 状态不落盘：K 歌是一次会话，退出就还回去。用户原来的开关与强度存在各自的 store 里，这里只记一份
// 内存快照（`restore`），进程结束就没了。
//
// 同理，会话里的调音台改动一律不写存储（`persist: false`）：以前这里会把手上的「伴奏 + 人声 0」直接
// 写进 `folia_stem_mixer_gains`，只要有一次会话没走到 `exitKaraoke`（结算卡点 × 不退出、关窗、崩溃、
// 热重载），用户自己的设置就被永久改成伴奏，之后每次进 K 歌拍到的「原样」快照也是脏的 —— 表现为
// 「退出 K 歌后放歌没有原唱」。

type KaraokeRestore = {
    enabled: boolean;
    gains: StemMixerGains;
    /** 进来时 automix 是开着的：退出要重新打开。 */
    automix: boolean;
    /** 进来时 MV 背景是开着还是关着：退出要还回去。 */
    mvBackground: boolean;
};

/** 进入 K 歌之前的播放设置：退出时还回去。 */
let restore: KaraokeRestore | null = null;

export type KaraokeExitOptions = {
    /** 结算流程结束（关闭结算卡、「完成」）：退出后回到进 K 歌前的位置继续播放。 */
    resumePlayback?: boolean;
};

export type KaraokeState = {
    /** 在 K 歌会话里：面板停在 K 歌页签、调音台被接管。 */
    karaokeActive: boolean;
    /** 为了开 K 歌把自动混音临时关了（面板上要说一声，不然用户以为自己关的）。 */
    pausedAutomix: boolean;
    enterKaraoke: () => void;
    exitKaraoke: (options?: KaraokeExitOptions) => void;
};

export const useKaraokeStore = create<KaraokeState>((set, get) => ({
    karaokeActive: false,
    pausedAutomix: false,
    enterKaraoke: () => {
        if (get().karaokeActive) return;
        // 这一场从 0:00 开始唱，先把「从哪儿来的」记下来：结算流程结束后要回这里接着听。
        rememberResumePoint(selectDisplaySong(usePlaybackStore.getState()), currentTime.get());
        const mixer = useStemMixerStore.getState();
        const automix = useAutomixSettingsStore.getState();
        // MV 背景：唱歌的时候默认铺满整页，退出再还给用户进来之前的设置
        const mvBackground = useVideoBackgroundStore.getState();
        // 已经开着调音台时也要记：退出要还回「开着 + 原来的强度」，不是「关掉」。
        restore = {
            enabled: mixer.stemMixerEnabled,
            gains: mixer.stemMixerGains,
            automix: automix.automixEnabled,
            mvBackground: mvBackground.enabled,
        };
        if (!mvBackground.enabled) mvBackground.setSetting('enabled', true);
        const pausedAutomix = automix.automixEnabled;
        // 先关 automix 再开调音台：反过来的话 useStemMixer 会先看到 blocked，白发一轮「准备伴奏」。
        if (pausedAutomix) automix.handleToggleAutomix(false);
        // 接管只改内存：这两步要是落盘，没走完退出的会话就会把伴奏留在用户设置里。
        mixer.handleToggleStemMixer(true, { persist: false });
        mixer.handleApplyStemMixerPreset('karaoke', { persist: false });
        // 原唱开关跨会话记忆：上次唱的时候开着，这次进来也开着，推子同步到「开启音量」；
        // 上次是关的（或第一次进来）就保持 karaoke 预设的人声 0，别让按钮写着开、实际没声。
        const settings = useKaraokeSettingsStore.getState();
        useKaraokeTakeStore.getState().setGuideOn(settings.guideOn);
        if (settings.guideOn) {
            // 同样只改内存：退出时整份还原（见 exitKaraoke）。
            mixer.handleSetStemMixerGain('vocals', guideGainOfPercent(settings.guideGainPercent));
        }
        useKaraokeStageStore.getState().reset();
        // 只在这一个点记「最近唱过」：进会话的那一刻、且已经有当前曲目。舞台里换歌不算新的一场
        // （换歌可能只是试听伴奏），退出再进才算。
        const singing = selectDisplaySong(usePlaybackStore.getState());
        if (singing) rememberKaraokeSong(singing);
        set({ karaokeActive: true, pausedAutomix });
    },
    exitKaraoke: (options) => {
        if (!get().karaokeActive) return;
        // 结算流程走完的退出：KaraokeStage 卸载时据此把播放头放回进 K 歌前的位置。
        if (options?.resumePlayback) requestResumePoint();
        const back = restore;
        restore = null;
        // 升降调是会话态：退出必须归零，worklet 的订阅会把 key=0 推过去，
        // 否则退出后普通播放会一直停在唱时选的调，且界面上没有地方能改回来。
        useKaraokeTakeStore.getState().setKey(0);
        set({ karaokeActive: false, pausedAutomix: false });
        if (!back) return;
        const mixer = useStemMixerStore.getState();
        // 先把强度还回去再关开关：关掉的那一刻 worklet 已经交叉回输入，不会漏出一声憋着的人声。
        // 会话里一处都没写过存储（见 enterKaraoke 与 KaraokeStage 的推子），存储里仍是用户自己的值，
        // 所以这里也只改内存，不再回写一遍。
        STEM_MIXER_STEMS.forEach((stem, index) => mixer.handleSetStemMixerGain(stem, back.gains[index]));
        mixer.handleToggleStemMixer(back.enabled, { persist: false });
        if (back.automix) useAutomixSettingsStore.getState().handleToggleAutomix(true);
        useVideoBackgroundStore.getState().setSetting('enabled', back.mvBackground);
    },
}));

/** 不要在 K 歌里丢掉用户自己的调音台设置：只在会话内改动，退出时整份还原。 */
export const karaokeSnapshot = (): KaraokeRestore | null => (restore ? { ...restore } : null);
