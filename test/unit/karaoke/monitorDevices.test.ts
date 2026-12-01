import { describe, expect, it } from 'vitest';

import {
    collectMonitorDevices,
    deviceIdentity,
    effectiveDelayMs,
    isHighMonitorLatency,
    looksLikeHeadphone,
    looksWireless,
    measureMonitorLatency,
    resolveEchoCancellation,
} from '../../../src/karaoke/monitor/monitorDevices';

// test/unit/karaoke/monitorDevices.test.ts
// 耳返的纯换算：设备名判定、AEC 策略、延迟补偿。这些分支在界面上看不出对错。

const device = (kind: MediaDeviceKind, deviceId: string, label: string, groupId = ''): MediaDeviceInfo => ({
    kind, deviceId, label, groupId, toJSON: () => ({}),
});

describe('looksLikeHeadphone', () => {
    it('recognises Chinese and English headphone labels', () => {
        expect(looksLikeHeadphone('耳机 (WH-1000XM5 · 蓝牙)')).toBe(true);
        expect(looksLikeHeadphone('Headphones (AirPods Pro)')).toBe(true);
        expect(looksLikeHeadphone('Headset (MCHOSE V9 Turbo+)')).toBe(true);
    });

    it('does not mistake speakers or an empty label for headphones', () => {
        expect(looksLikeHeadphone('扬声器 (Realtek High Definition Audio)')).toBe(false);
        expect(looksLikeHeadphone('Speakers (2- Logitech)')).toBe(false);
        expect(looksLikeHeadphone('蓝牙音箱 (JBL Flip)')).toBe(false);
        expect(looksLikeHeadphone('')).toBe(false);
    });
});

describe('collectMonitorDevices', () => {
    it('keeps kinds apart, drops unnamed devices, and remembers headphone outputs', () => {
        const collected = collectMonitorDevices([
            device('audioinput', 'mic-1', '麦克风 (MCHOSE V9 Turbo+)'),
            device('audiooutput', 'hp-1', '耳机 (MCHOSE V9 Turbo+)'),
            device('audiooutput', 'spk-1', '扬声器 (Realtek)'),
            device('audiooutput', 'hidden-1', ''),
            device('videoinput', 'cam-1', 'Camera'),
        ]);
        expect(collected.inputs.map(item => item.value)).toEqual(['', 'mic-1']);
        expect(collected.outputs.map(item => item.value)).toEqual(['', 'hp-1', 'spk-1']);
        expect([...collected.headphoneIds]).toEqual(['hp-1']);
    });

    it('treats a Windows "speaker" paired with a same-ID microphone as a headset', () => {
        const collected = collectMonitorDevices([
            device('audioinput', 'mic-default', 'Default - 麦克风 (MCHOSE V9 Turbo+) (3837:600a)'),
            device('audiooutput', 'out-default', 'Default - 扬声器 (MCHOSE V9 Turbo+) (3837:600a)'),
            device('audiooutput', 'monitor', '3 - D55 (AMD High Definition Audio Device)'),
        ]);
        expect(deviceIdentity('Default - 麦克风 (MCHOSE V9 Turbo+) (3837:600a)')).toBe('3837:600a');
        expect(deviceIdentity('Default - 扬声器 (MCHOSE V9 Turbo+) (3837:600a)')).toBe('3837:600a');
        expect([...collected.headphoneIds]).toEqual(['out-default']);
    });

    it('does not mistake same-named onboard mic and speaker for a headset', () => {
        const collected = collectMonitorDevices([
            device('audioinput', 'mic', '麦克风 (Realtek High Definition Audio)'),
            device('audiooutput', 'spk', '扬声器 (Realtek High Definition Audio)'),
        ]);
        expect(deviceIdentity('扬声器 (Realtek High Definition Audio)')).toBe('');
        expect([...collected.headphoneIds]).toEqual([]);
    });

    it('names a bare "Default" output after its sibling, so follow-system still reads as wireless', () => {
        const collected = collectMonitorDevices([
            device('audioinput', 'mic', '麦克风 (WH-1000XM5)', 'g1'),
            device('audiooutput', 'default', 'Default', 'g1'),
            device('audiooutput', 'hp', '耳机 (WH-1000XM5 · 蓝牙)', 'g1'),
            device('audiooutput', 'spk', '扬声器 (Realtek)', 'g2'),
        ]);
        const label = collected.outputs.find(item => item.value === 'default')?.label ?? '';
        expect(label).toBe('耳机 (WH-1000XM5 · 蓝牙)');
        expect(looksWireless(label)).toBe(true);
        expect([...collected.headphoneIds]).toEqual(['default', 'hp']);
    });

    it('keeps a descriptive "Default - …" label as it is', () => {
        const collected = collectMonitorDevices([
            device('audiooutput', 'default', 'Default - 耳机 (MCHOSE V9 Turbo+)', 'g1'),
            device('audiooutput', 'hp', '耳机 (MCHOSE V9 Turbo+)', 'g1'),
        ]);
        expect(collected.outputs.find(item => item.value === 'default')?.label)
            .toBe('Default - 耳机 (MCHOSE V9 Turbo+)');
    });
});

describe('resolveEchoCancellation', () => {
    it('turns AEC off for headphones and on for speakers in auto mode', () => {
        expect(resolveEchoCancellation('auto', true)).toBe(false);
        expect(resolveEchoCancellation('auto', false)).toBe(true);
    });

    it('honours an explicit override', () => {
        expect(resolveEchoCancellation('raw', false)).toBe(false);
        expect(resolveEchoCancellation('aec', true)).toBe(true);
    });
});

describe('measureMonitorLatency', () => {
    it('adds decode, render and capture buffers together', () => {
        const context = { baseLatency: 0.01, outputLatency: 0.012 } as unknown as AudioContext;
        const track = { getSettings: () => ({ latency: 0.01 }) } as unknown as MediaStreamTrack;
        expect(measureMonitorLatency(context, track)).toEqual({
            baseMs: 10, outputMs: 12, captureMs: 10, totalMs: 32,
        });
    });

    it('uses the base latency as the output floor when the browser reports none', () => {
        const context = { baseLatency: 0.01, outputLatency: 0 } as unknown as AudioContext;
        const track = { getSettings: () => ({ latency: 0.01 }) } as unknown as MediaStreamTrack;
        expect(measureMonitorLatency(context, track)).toEqual({
            baseMs: 10, outputMs: 10, captureMs: 10, totalMs: 30,
        });
    });

    it('falls back to zero when the browser reports nothing', () => {
        expect(measureMonitorLatency(null, null).totalMs).toBe(0);
    });
});

describe('looksWireless', () => {
    it('flags Bluetooth-style outputs on either platform', () => {
        expect(looksWireless('耳机 (WH-1000XM5 · 蓝牙)')).toBe(true);
        expect(looksWireless('Headphones (AirPods Pro)')).toBe(true);
        expect(looksWireless('Speakers (Bluetooth Audio)')).toBe(true);
        expect(looksWireless('无线耳机 (Buds Air)')).toBe(true);
    });

    it('keeps wired outputs and an empty label out of the block', () => {
        expect(looksWireless('Headset (MCHOSE V9 Turbo+)')).toBe(false);
        expect(looksWireless('扬声器 (Realtek High Definition Audio)')).toBe(false);
        expect(looksWireless('')).toBe(false);
    });
});

describe('effectiveDelayMs', () => {
    it('uses the measured value in auto and offsets it in manual', () => {
        expect(effectiveDelayMs('auto', 25, 32)).toBe(32);
        expect(effectiveDelayMs('manual', 25, 32)).toBe(57);
    });

    it('prefers the calibrated value over the driver estimate', () => {
        expect(effectiveDelayMs('auto', 0, 12, 46)).toBe(46);
        expect(effectiveDelayMs('manual', 10, 12, 46)).toBe(56);
    });

    it('clamps to ±600 ms', () => {
        expect(effectiveDelayMs('manual', 700, 32)).toBe(600);
        expect(effectiveDelayMs('manual', -700, 32)).toBe(-600);
        expect(effectiveDelayMs('auto', 0, 900)).toBe(600);
    });
});

describe('isHighMonitorLatency', () => {
    it('flags anything past the ~30 ms a singer can follow', () => {
        expect(isHighMonitorLatency(28)).toBe(false);
        expect(isHighMonitorLatency(32)).toBe(true);
        expect(isHighMonitorLatency(192)).toBe(true);
    });
});
