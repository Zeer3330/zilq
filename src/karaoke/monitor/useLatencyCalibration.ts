// src/karaoke/monitor/useLatencyCalibration.ts
// 环回延迟校准的编排：临时干净麦克风 + 耳返输出设备播 click → 录 2 s → 互相关估总延迟 → 按设备对存。
// 校准期间暂停演唱录音，避免 click 进成品。回放链路本身在 latencyCalibration.ts（纯函数，node 可测）。

import { useCallback, useEffect, useRef, useState } from 'react';

import { applySavedAudioOutputToContext } from '../../services/audioOutputSink';
import type { KaraokeRecorder } from '../record/karaokeRecorder';
import { registerCalibrationAction } from './calibrationBridge';
import { estimateOffsetMs, makeClickTrain } from './latencyCalibration';
import { getCalibration, saveCalibration, type CalibrationEntry } from './monitorSettings';

const CAPTURE_SEC = 2;

type UseLatencyCalibrationArgs = {
    recorderRef: React.RefObject<KaraokeRecorder | null>;
    inputDeviceId: string;
    outputDeviceId: string;
    /** 输出是蓝牙/无线时禁用：环回往返 100 ms 以上且耳返本就被拦，校准没意义。 */
    enabled: boolean;
};

type CalibrationResult = 'ok' | 'no-signal' | 'error';

/**
 * 播 click 并录回：临时 AudioContext 的输出指向耳返设备，输入走一条关掉 AEC/降噪/AGC 的临时麦克风。
 * 用 ScriptProcessor 抓 2 s 原始 PCM（短命、只在校准时用，不在演唱热路径），返回录回的样本与采样率。
 */
const captureLoopback = async (
    outputDeviceId: string,
    inputDeviceId: string,
): Promise<{ recorded: Float32Array; reference: Float32Array; rate: number }> => {
    const audio: MediaTrackConstraints = {
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false,
        ...(inputDeviceId ? { deviceId: { exact: inputDeviceId } } : {}),
    };
    const stream = await navigator.mediaDevices.getUserMedia({ audio });
    const context = new AudioContext({ latencyHint: 'interactive' });
    try {
        await applySavedAudioOutputToContext(context, outputDeviceId);
        const rate = context.sampleRate;
        const reference = makeClickTrain(rate);
        const clickBuffer = context.createBuffer(1, reference.length, rate);
        clickBuffer.copyToChannel(reference, 0);

        const source = context.createMediaStreamSource(stream);
        const processor = context.createScriptProcessor(4096, 1, 1);
        const chunks: Float32Array[] = [];
        let captured = 0;
        processor.onaudioprocess = (event) => {
            chunks.push(new Float32Array(event.inputBuffer.getChannelData(0)));
            captured += event.inputBuffer.length;
        };
        const silentSink = context.createGain();
        silentSink.gain.value = 0;
        source.connect(processor);
        processor.connect(silentSink);
        silentSink.connect(context.destination);

        const click = context.createBufferSource();
        click.buffer = clickBuffer;
        click.connect(context.destination);
        await context.resume().catch(() => undefined);
        click.start();
        await new Promise(resolve => setTimeout(resolve, CAPTURE_SEC * 1000));
        click.stop();
        click.disconnect();
        source.disconnect();
        processor.disconnect();
        silentSink.disconnect();

        const recorded = new Float32Array(captured);
        let offset = 0;
        chunks.forEach((chunk) => { recorded.set(chunk, offset); offset += chunk.length; });
        return { recorded, reference, rate };
    } finally {
        stream.getTracks().forEach(track => track.stop());
        await context.close().catch(() => undefined);
    }
};

export const useLatencyCalibration = ({
    recorderRef, inputDeviceId, outputDeviceId, enabled,
}: UseLatencyCalibrationArgs) => {
    const [calibrating, setCalibrating] = useState(false);
    const [entry, setEntry] = useState<CalibrationEntry | null>(
        () => getCalibration(inputDeviceId, outputDeviceId),
    );
    const [error, setError] = useState<CalibrationResult | null>(null);
    const busyRef = useRef(false);

    useEffect(() => {
        setEntry(getCalibration(inputDeviceId, outputDeviceId));
    }, [inputDeviceId, outputDeviceId]);

    const calibrate = useCallback(async (): Promise<CalibrationResult> => {
        if (busyRef.current || !enabled) return 'error';
        busyRef.current = true;
        setCalibrating(true);
        setError(null);
        const recorder = recorderRef.current;
        // 暂停演唱录音：click 从输出设备回灌麦克风，不能让它进成品。resume 按暂停时的位置续录。
        const resumeAt = recorder?.positionNow() ?? 0;
        recorder?.pause();
        try {
            const { recorded, reference, rate } = await captureLoopback(outputDeviceId, inputDeviceId);
            const ms = estimateOffsetMs(recorded, reference, rate);
            if (ms === null) {
                setError('no-signal');
                return 'no-signal';
            }
            setEntry(saveCalibration(inputDeviceId, outputDeviceId, ms));
            return 'ok';
        } catch (cause) {
            console.warn('[KaraokeCalibration] 环回校准失败', cause);
            setError('error');
            return 'error';
        } finally {
            recorder?.resume(resumeAt);
            busyRef.current = false;
            setCalibrating(false);
        }
    }, [enabled, inputDeviceId, outputDeviceId, recorderRef]);

    // 命令面板经桥触发同一个校准；isAvailable 与抽屉按钮同一判断（enabled）。
    useEffect(() => {
        registerCalibrationAction({ calibrate, canCalibrate: enabled });
        return () => registerCalibrationAction(null);
    }, [calibrate, enabled]);

    return { calibrating, entry, error, calibrate };
};
