import { useCallback, useEffect, useRef, useState } from 'react';

import { useAudioSettingsStore } from '../../stores/useAudioSettingsStore';
import type { KaraokeRecorder } from '../record/karaokeRecorder';
import { useKaraokeTakeStore } from '../karaokeTake';
import { KaraokeMonitorEngine } from './monitorEngine';
import {
    collectMonitorDevices,
    effectiveDelayMs,
    isHighMonitorLatency,
    looksLikeHeadphone,
    looksWireless,
    resolveEchoCancellation,
} from './monitorDevices';
import { getStemMixerPlayer } from '../../services/stemMixer/stemMixerPlayer';
import { monitorContextPlan } from './monitorContextPlan';
import { useKaraokeMonitorSettingsStore } from './monitorSettings';
import type { DelayMode, InputProcessing, MonitorDevices, MonitorLatency } from './monitorTypes';
import { useLatencyCalibration } from './useLatencyCalibration';

// src/karaoke/monitor/useKaraokeMonitor.ts
// 把设备列表、输入处理策略、耳返引擎和延迟补偿串成一个 hook；舞台侧窗只传状态和回调。

const EMPTY_DEVICES: MonitorDevices = { inputs: [], outputs: [], headphoneIds: new Set() };
const EMPTY_LATENCY: MonitorLatency = { baseMs: 0, outputMs: 0, captureMs: 0, totalMs: 0 };

type UseKaraokeMonitorArgs = {
    recorderRef: React.RefObject<KaraokeRecorder | null>;
    hasMic: boolean;
};

export const useKaraokeMonitor = ({ recorderRef, hasMic }: UseKaraokeMonitorArgs) => {
    const settings = useKaraokeMonitorSettingsStore();
    const playbackOutputId = useAudioSettingsStore(state => state.audioOutputDeviceId);
    const monitorOn = useKaraokeTakeStore(state => state.monitorOn);
    const takeSetMonitorOn = useKaraokeTakeStore(state => state.setMonitorOn);
    // 用户切换开关时既改会话态也记住偏好；唱完那次临时停监听直接走 takeSetMonitorOn，不写偏好。
    const setMonitorOn = useCallback((on: boolean) => {
        takeSetMonitorOn(on);
        settings.setEnabled(on);
    }, [takeSetMonitorOn, settings]);

    const [devices, setDevices] = useState<MonitorDevices>(EMPTY_DEVICES);
    const [latency, setLatency] = useState<MonitorLatency>(EMPTY_LATENCY);
    const [sinkApplied, setSinkApplied] = useState(true);
    const [attached, setAttached] = useState(false);
    const [micSwapError, setMicSwapError] = useState(false);
    /** 每次重建麦克风 track 就 +1：评分分析器和耳返都要换源。 */
    const [micEpoch, setMicEpoch] = useState(0);
    const engineRef = useRef<KaraokeMonitorEngine | null>(null);
    if (!engineRef.current) engineRef.current = new KaraokeMonitorEngine();

    const refreshDevices = useCallback(async () => {
        try {
            const list = await navigator.mediaDevices.enumerateDevices();
            setDevices(collectMonitorDevices(list));
        } catch (error) {
            console.warn('[KaraokeMonitor] device enumeration failed', error);
        }
    }, []);

    // K 歌拿到麦克风权限后才有设备名；这时枚举一次，既给下拉用也给 AEC 判定用。
    useEffect(() => {
        if (!hasMic) return;
        void refreshDevices();
    }, [hasMic, refreshDevices]);

    // 会话期间一直订阅：录音中插上耳机也要立刻重算 AEC 策略，不能等用户打开抽屉才发现。
    // K 歌本来就占着麦克风，这点设备监控开销换来的是热插拔即时生效和采集服务的释放。
    useEffect(() => {
        if (!hasMic) return;
        const onChange = () => { void refreshDevices(); };
        navigator.mediaDevices.addEventListener('devicechange', onChange);
        return () => navigator.mediaDevices.removeEventListener('devicechange', onChange);
    }, [hasMic, refreshDevices]);

    // AEC 看的是伴奏出口（漏进麦克风的回声来源），耳返自消看的是耳返出口，两者可以不同。
    const labelOf = (id: string): string => (
        devices.outputs.find(device => device.value === (id || 'default'))?.label ?? ''
    );
    const isHeadphoneOutput = (id: string): boolean => {
        const wanted = id || 'default';
        return devices.headphoneIds.has(wanted) || looksLikeHeadphone(labelOf(wanted));
    };
    const playbackIsHeadphone = isHeadphoneOutput(playbackOutputId);
    const monitorOutputIsHeadphone = isHeadphoneOutput(settings.outputDeviceId);
    // 蓝牙/无线耳返：往返 100 ms 起，边唱边听必然拖拍，硬拦掉比让人以为坏了强。
    const monitorOutputWireless = looksWireless(labelOf(settings.outputDeviceId));
    // 判定不了时按外放处理：宁可偶发吞字，也不能让伴奏灌进评分。
    const desiredAec = resolveEchoCancellation(settings.processing, playbackIsHeadphone);

    // 约束只能在 getUserMedia 时定死；策略变了就重建 track，再用当前播放头断段续录。
    useEffect(() => {
        if (!hasMic) return;
        const recorder = recorderRef.current;
        if (!recorder || recorder.micEchoCancellation() === desiredAec) return;
        let cancelled = false;
        void recorder.swapMicStream(desiredAec, settings.inputDeviceId).then((ok) => {
            if (cancelled) return;
            setMicSwapError(!ok);
            if (ok) setMicEpoch(epoch => epoch + 1);
        });
        return () => { cancelled = true; };
    }, [desiredAec, hasMic, recorderRef, settings.inputDeviceId]);

    // 外放 + 耳返会被 AEC 自己消掉：判定成外放就不建耳返通路，UI 同时给出提示。
    // 无线输出同理：延迟量级已经超出「能边唱边听」的范围，建了也只是让人以为坏了。
    const canMonitor = monitorOn && hasMic && monitorOutputIsHeadphone && !monitorOutputWireless;
    const wirelessBlocking = monitorOn && hasMic && monitorOutputIsHeadphone && monitorOutputWireless;

    // 音量变化只调增益，不拆图重建；用 ref 给 attach 读初值，避免把音量塞进依赖。
    const volumeRef = useRef(settings.volumePercent);
    volumeRef.current = settings.volumePercent;
    // 混响档位是会话里的设置（结算页也能改）：换档只换冲激响应，不重建整张耳返图。
    const reverb = useKaraokeTakeStore(state => state.reverb);
    const reverbRef = useRef(reverb);
    reverbRef.current = reverb;

    useEffect(() => {
        const engine = engineRef.current;
        if (!engine) return;
        if (!canMonitor) {
            setAttached(false);
            void engine.detach();
            return;
        }
        const stream = recorderRef.current?.micStreamForAnalysis();
        if (!stream) return;
        let cancelled = false;
        // 耳返输出与伴奏播放同设备时复用播放 context（省一层输出缓冲）；不同设备才让引擎自建。
        const plan = monitorContextPlan(playbackOutputId, settings.outputDeviceId);
        const sharedContext = plan.shared ? (getStemMixerPlayer()?.audioContext() ?? null) : null;
        void engine.attach(stream, settings.outputDeviceId, volumeRef.current, reverbRef.current, sharedContext).then((result) => {
            if (cancelled || result.stale) return;
            setLatency(result.latency);
            setSinkApplied(result.sinkApplied);
            setAttached(true);
        });
        return () => {
            cancelled = true;
            setAttached(false);
            void engine.detach();
        };
    }, [canMonitor, micEpoch, recorderRef, settings.outputDeviceId, playbackOutputId]);

    useEffect(() => {
        engineRef.current?.setVolume(settings.volumePercent);
    }, [settings.volumePercent]);

    useEffect(() => {
        engineRef.current?.setReverb(reverb);
    }, [reverb]);

    // 校准只在有线耳返可用时开放（无线输出已被硬拦，环回往返 100 ms 以上没意义）。
    const calibration = useLatencyCalibration({
        recorderRef,
        inputDeviceId: settings.inputDeviceId,
        outputDeviceId: settings.outputDeviceId,
        enabled: hasMic && monitorOutputIsHeadphone && !monitorOutputWireless,
    });

    // 补偿 = 输出 + 采集（§16.1）：歌手跟着「听到的伴奏」唱，两段延迟都要补回成品。
    // 有环回校准值优先用它（实测、含两段），没有才退回驱动的 capture + max(outputLatency, baseLatency) 估计。
    // 评分端与成品端都读 take.delayMs 这一个值，方向不变。
    const captureMs = recorderRef.current?.micCaptureLatencyMs() ?? 0;
    const outputMs = Math.max(latency.outputMs, latency.baseMs);
    const estimatedMs = captureMs + outputMs;
    const delayMs = effectiveDelayMs(
        settings.delayMode,
        settings.manualOffsetMs,
        estimatedMs,
        calibration.entry?.ms ?? null,
    );
    useEffect(() => {
        useKaraokeTakeStore.getState().setDelayMs(hasMic ? delayMs : 0);
    }, [delayMs, hasMic]);

    const setInputDevice = useCallback((id: string) => {
        const previous = settings.inputDeviceId;
        settings.setInputDeviceId(id);
        const recorder = recorderRef.current;
        if (!recorder || !hasMic) return;
        void recorder.swapMicStream(desiredAec, id).then((ok) => {
            if (!ok) {
                // 设备被占用或已拔掉：把选择回退到实际在用的那只，别让下拉和录音脱节。
                settings.setInputDeviceId(previous);
                setMicSwapError(true);
                return;
            }
            setMicSwapError(false);
            setMicEpoch(epoch => epoch + 1);
        });
    }, [desiredAec, hasMic, recorderRef, settings]);

    const setOutputDevice = useCallback((id: string) => {
        // 不直接 setSinkId：共用播放 context 时那样会把伴奏也一起切走。改 id 后由 attach effect
        // 按新的 device 判 plan —— 同设备重建在播放 context 上，异设备才另起 context + setSinkId。
        settings.setOutputDeviceId(id);
        void refreshDevices();
    }, [refreshDevices, settings]);

    const setVolumePercent = useCallback((percent: number) => {
        settings.setVolumePercent(percent);
    }, [settings]);

    const setDelayMode = useCallback((mode: DelayMode) => { settings.setDelayMode(mode); }, [settings]);
    const setManualOffsetMs = useCallback((ms: number) => { settings.setManualOffsetMs(ms); }, [settings]);
    const setProcessing = useCallback((mode: InputProcessing) => { settings.setProcessing(mode); }, [settings]);

    const echoCancellationActive = recorderRef.current?.micEchoCancellation() ?? desiredAec;
    const highLatency = isHighMonitorLatency(latency.totalMs);
    const speakerBlocking = monitorOn && hasMic && !monitorOutputIsHeadphone;

    // 每场 K 歌开始时按上次的偏好决定要不要监听；唱完的临时停监听不写偏好，所以下一场还能恢复。
    useEffect(() => {
        takeSetMonitorOn(useKaraokeMonitorSettingsStore.getState().enabled);
    }, [takeSetMonitorOn]);

    useEffect(() => () => {
        void engineRef.current?.detach();
    }, []);

    // 重唱换了 recorder 但 hasMic 值不变，评分分析器与耳返都靠 micEpoch 跟着换新流。
    const markRecorderReplaced = useCallback(() => {
        setMicEpoch(epoch => epoch + 1);
    }, []);

    return {
        inputs: devices.inputs,
        outputs: devices.outputs,
        refreshDevices,
        inputDeviceId: settings.inputDeviceId,
        setInputDevice,
        outputDeviceId: settings.outputDeviceId,
        setOutputDevice,
        monitorOn,
        setMonitorOn,
        volumePercent: settings.volumePercent,
        setVolumePercent,
        delayMode: settings.delayMode,
        setDelayMode,
        manualOffsetMs: settings.manualOffsetMs,
        setManualOffsetMs,
        processing: settings.processing,
        setProcessing,
        latency,
        delayMs,
        echoCancellationActive,
        playbackIsHeadphone,
        monitorOutputIsHeadphone,
        speakerBlocking,
        wirelessBlocking,
        highLatency,
        micSwapError,
        sinkApplied,
        micEpoch,
        markRecorderReplaced,
        listening: attached && canMonitor,
        calibrating: calibration.calibrating,
        calibrationEntry: calibration.entry,
        calibrationError: calibration.error,
        calibrate: calibration.calibrate,
        canCalibrate: hasMic && monitorOutputIsHeadphone && !monitorOutputWireless,
    };
};
