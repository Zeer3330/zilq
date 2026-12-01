import { create } from 'zustand';

import { getStoredString, setStoredString } from '../stores/storagePrimitives';
import { DEFAULT_VOCAL_PRESET, type VocalPresetId } from './presets/presetTypes';
import { presetOf } from './presets';

// src/karaoke/karaokeSettingsStore.ts
// K 歌里跨会话保留的设置：原唱开关、原唱音量、音效 preset、智能伴唱开关。
// 它们不能放在 useKaraokeTakeStore 里：那一份是会话状态，退出 K 歌要把调音台整份还原，
// 而这几项要留到下次（退出时还原的是当前增益/档位，不是这些偏好）。

const GUIDE_ON_KEY = 'folia_karaoke_guide_on';
const GUIDE_GAIN_KEY = 'folia_karaoke_guide_gain';
const PRESET_KEY = 'folia_karaoke_preset';
const SMART_GUIDE_KEY = 'folia_karaoke_smart_guide';
const PITCH_CORRECT_KEY = 'folia_karaoke_pitch_correct';

/** 界面上的 0–100。调音台的增益是 0–2，所以 12 对应 0.24。 */
export const GUIDE_GAIN_PERCENT_MAX = 100;
export const DEFAULT_GUIDE_GAIN_PERCENT = 12;

const clampPercent = (value: number): number => (
    Number.isFinite(value) ? Math.round(Math.max(0, Math.min(GUIDE_GAIN_PERCENT_MAX, value))) : DEFAULT_GUIDE_GAIN_PERCENT
);

const readStoredPercent = (): number => {
    const stored = getStoredString(GUIDE_GAIN_KEY, '');
    return stored === '' ? DEFAULT_GUIDE_GAIN_PERCENT : clampPercent(Number(stored));
};

/** 未知 id（旧配置/手改过的值）退回默认档，不让一个坏字符串把链参数变空。 */
const readStoredPreset = (): VocalPresetId => {
    const stored = getStoredString(PRESET_KEY, '');
    return stored === '' ? DEFAULT_VOCAL_PRESET : presetOf(stored).id;
};

const readStoredSmartGuide = (): boolean => getStoredString(SMART_GUIDE_KEY, '') === '1';

const readStoredPitchCorrect = (): number => {
    const stored = getStoredString(PITCH_CORRECT_KEY, '');
    return stored === '' ? 0 : clampPercent(Number(stored));
};

/** 原唱开关的默认值：关。没存过（第一次进 K 歌）时按关处理。 */
const readStoredGuideOn = (): boolean => getStoredString(GUIDE_ON_KEY, '') === '1';

export type KaraokeSettingsState = {
    /** 原唱（引导人声）开关偏好：下次进 K 歌照着它恢复。 */
    guideOn: boolean;
    /** 打开原唱时使用的人声音量，界面百分比。 */
    guideGainPercent: number;
    /** 音效 preset 偏好。 */
    preset: VocalPresetId;
    /** 智能伴唱开关偏好。 */
    smartGuide: boolean;
    /** 修音强度偏好，界面百分比（0 = 不修）。 */
    pitchCorrect: number;
    setGuideGainPercent: (percent: number) => void;
    setGuideOn: (on: boolean) => void;
    setPreset: (id: VocalPresetId) => void;
    setSmartGuide: (on: boolean) => void;
    setPitchCorrect: (percent: number) => void;
};

export const useKaraokeSettingsStore = create<KaraokeSettingsState>((set) => ({
    guideOn: readStoredGuideOn(),
    guideGainPercent: readStoredPercent(),
    preset: readStoredPreset(),
    smartGuide: readStoredSmartGuide(),
    pitchCorrect: readStoredPitchCorrect(),
    setGuideOn: (on) => {
        setStoredString(GUIDE_ON_KEY, on ? '1' : '0');
        set({ guideOn: on });
    },
    setGuideGainPercent: (percent) => {
        const next = clampPercent(percent);
        setStoredString(GUIDE_GAIN_KEY, String(next));
        set({ guideGainPercent: next });
    },
    setPreset: (id) => {
        const next = presetOf(id).id;
        setStoredString(PRESET_KEY, next);
        set({ preset: next });
    },
    setSmartGuide: (on) => {
        setStoredString(SMART_GUIDE_KEY, on ? '1' : '0');
        set({ smartGuide: on });
    },
    setPitchCorrect: (percent) => {
        const next = clampPercent(percent);
        setStoredString(PITCH_CORRECT_KEY, String(next));
        set({ pitchCorrect: next });
    },
}));

/** 界面百分比 → 分轨调音台的增益（0–2）。 */
export const guideGainOfPercent = (percent: number): number => clampPercent(percent) / 50;
