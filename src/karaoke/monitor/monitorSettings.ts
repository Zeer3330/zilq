import { create } from 'zustand';

import { getStoredString, readStoredString, setStoredString } from '../../stores/storagePrimitives';
import { clampDelayMs } from './monitorDevices';
import type { DelayMode, InputProcessing } from './monitorTypes';

// src/karaoke/monitor/monitorSettings.ts
// 耳返跨会话保留的选择：开关、设备、音量、延迟档位、输入处理策略。
// 开关偏好记在这里，会话里实际是否监听仍是 karaokeTake.monitorOn（唱完要临时停，不写偏好）。

const KEYS = {
    enabled: 'folia_karaoke_monitor_enabled',
    output: 'folia_karaoke_monitor_output',
    input: 'folia_karaoke_monitor_input',
    volume: 'folia_karaoke_monitor_volume',
    delayMode: 'folia_karaoke_monitor_delay_mode',
    manualOffset: 'folia_karaoke_monitor_manual_offset',
    processing: 'folia_karaoke_monitor_processing',
    calibration: 'folia_karaoke_latency_calibration',
} as const;

/** 环回校准结果：输入设备 × 输出设备 → { ms, at }。空串设备 id 表示跟随系统。 */
export type CalibrationEntry = { ms: number; at: number };
export type CalibrationMap = Record<string, CalibrationEntry>;

export const calibrationKey = (inputId: string, outputId: string): string => (
    `${inputId || 'default'}×${outputId || 'default'}`
);

const readCalibrationMap = (): CalibrationMap => {
    const raw = readStoredString(KEYS.calibration);
    if (!raw) return {};
    try {
        const parsed = JSON.parse(raw) as CalibrationMap;
        return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
    } catch {
        return {};
    }
};

export const getCalibration = (inputId: string, outputId: string): CalibrationEntry | null => (
    readCalibrationMap()[calibrationKey(inputId, outputId)] ?? null
);

export const saveCalibration = (inputId: string, outputId: string, ms: number): CalibrationEntry => {
    const entry = { ms: Math.round(ms), at: Date.now() };
    const map = readCalibrationMap();
    map[calibrationKey(inputId, outputId)] = entry;
    setStoredString(KEYS.calibration, JSON.stringify(map));
    return entry;
};

export const DEFAULT_MONITOR_VOLUME = 70;

// 存储调用直接吃 KEYS.x：D507 的扫描器认得「常量对象成员」这种键写法，经本地包装转一层就认不出了。
const parseNumber = (stored: string, fallback: number): number => {
    if (stored === '') return fallback;
    const parsed = Number(stored);
    return Number.isFinite(parsed) ? parsed : fallback;
};

const clamp = (value: number, min: number, max: number, fallback: number): number => (
    Number.isFinite(value) ? Math.round(Math.max(min, Math.min(max, value))) : fallback
);

/** 默认开：没存过偏好时沿用原来的行为，只有明确关掉才记住关。 */
const readEnabled = (): boolean => getStoredString(KEYS.enabled, '') !== 'false';

const readDelayMode = (): DelayMode => (getStoredString(KEYS.delayMode, '') === 'manual' ? 'manual' : 'auto');
const readProcessing = (): InputProcessing => {
    const value = getStoredString(KEYS.processing, '');
    return value === 'aec' || value === 'raw' ? value : 'auto';
};

export type MonitorSettingsState = {
    enabled: boolean;
    outputDeviceId: string;
    inputDeviceId: string;
    volumePercent: number;
    delayMode: DelayMode;
    manualOffsetMs: number;
    processing: InputProcessing;
    setEnabled: (on: boolean) => void;
    setOutputDeviceId: (id: string) => void;
    setInputDeviceId: (id: string) => void;
    setVolumePercent: (percent: number) => void;
    setDelayMode: (mode: DelayMode) => void;
    setManualOffsetMs: (ms: number) => void;
    setProcessing: (processing: InputProcessing) => void;
};

export const useKaraokeMonitorSettingsStore = create<MonitorSettingsState>((set) => ({
    enabled: readEnabled(),
    outputDeviceId: getStoredString(KEYS.output, ''),
    inputDeviceId: getStoredString(KEYS.input, ''),
    volumePercent: clamp(parseNumber(getStoredString(KEYS.volume, ''), DEFAULT_MONITOR_VOLUME), 0, 100, DEFAULT_MONITOR_VOLUME),
    delayMode: readDelayMode(),
    manualOffsetMs: clampDelayMs(parseNumber(getStoredString(KEYS.manualOffset, ''), 0)),
    processing: readProcessing(),

    setEnabled: (on) => {
        setStoredString(KEYS.enabled, String(on));
        set({ enabled: on });
    },
    setOutputDeviceId: (id) => {
        const next = id === 'default' ? '' : id;
        setStoredString(KEYS.output, next);
        set({ outputDeviceId: next });
    },
    setInputDeviceId: (id) => {
        const next = id === 'default' ? '' : id;
        setStoredString(KEYS.input, next);
        set({ inputDeviceId: next });
    },
    setVolumePercent: (percent) => {
        const next = clamp(percent, 0, 100, DEFAULT_MONITOR_VOLUME);
        setStoredString(KEYS.volume, String(next));
        set({ volumePercent: next });
    },
    setDelayMode: (mode) => {
        setStoredString(KEYS.delayMode, mode);
        set({ delayMode: mode });
    },
    setManualOffsetMs: (ms) => {
        const next = clampDelayMs(ms);
        setStoredString(KEYS.manualOffset, String(next));
        set({ manualOffsetMs: next });
    },
    setProcessing: (processing) => {
        setStoredString(KEYS.processing, processing);
        set({ processing });
    },
}));
