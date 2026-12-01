// src/karaoke/monitor/useInputHealth.ts
// 把收音检测挂到已有的麦克风 analyser 上：100 ms 节流喂 reducer，只在等级变化时回调 UI。
// 不另开 analyser、不逐帧 setState（守 frontend-runtime-guardrails）。

import { useEffect, useRef, useState } from 'react';

import { INITIAL_INPUT_HEALTH, updateHealth, type InputHealthLevel, type InputHealthState } from './inputHealth';

export type AnalyserSource = {
    analyser: AnalyserNode;
    data: Float32Array<ArrayBuffer>;
    context: AudioContext;
};

type UseInputHealthArgs = {
    analyserRef: React.RefObject<AnalyserSource | null>;
    active: boolean;
};

const POLL_MS = 100;

export const useInputHealth = ({ analyserRef, active }: UseInputHealthArgs) => {
    const [health, setHealth] = useState<InputHealthState>(INITIAL_INPUT_HEALTH);
    const [level, setLevel] = useState<InputHealthLevel>('ok');
    const stateRef = useRef<InputHealthState>(INITIAL_INPUT_HEALTH);
    const historyRef = useRef<number[]>([]);

    useEffect(() => {
        if (!active) {
            stateRef.current = INITIAL_INPUT_HEALTH;
            historyRef.current = [];
            setHealth(INITIAL_INPUT_HEALTH);
            setLevel('ok');
            return;
        }
        const timer = setInterval(() => {
            const source = analyserRef.current;
            if (!source) return;
            source.analyser.getFloatTimeDomainData(source.data);
            const result = updateHealth(stateRef.current, source.data, source.context.sampleRate, historyRef.current);
            historyRef.current = result.history;
            const changed = result.state.level !== stateRef.current.level;
            stateRef.current = result.state;
            // 数值每 100 ms 更新一次；等级只在变化时通知，避免逐帧重渲染。
            setHealth(result.state);
            if (changed) setLevel(result.state.level);
        }, POLL_MS);
        return () => clearInterval(timer);
    }, [active, analyserRef]);

    return { health, level };
};
