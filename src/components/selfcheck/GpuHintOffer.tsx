import React, { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import ConfirmDialog from '../shared/ConfirmDialog';
import { getStoredBoolean, setStoredBoolean } from '../../stores/storagePrimitives';
import { useSettingsModalStore } from '../../stores/useSettingsModalStore';
import { useAutomixSettingsStore } from '../../stores/useAutomixSettingsStore';
import { useThemeSettingsStore } from '../../stores/useThemeSettingsStore';
import { useVisualizerSettingsStore } from '../../stores/useVisualizerSettingsStore';
import { settingsAnchorSubview } from '../../utils/settingsAnchorModel';
import { GPU_HINT_OFFERED_KEY, shouldOfferGpuHint } from './gpuHint';

// src/components/selfcheck/GpuHintOffer.tsx
// 跟 PerfCheckOffer 同一时机：第一次打开 automix 或智能动感（真正跑分析的那次）。先问主进程
// 当前活跃的适配器和适配器数量，只有「有独显可选但正在用核显」才打扰一次；确认后直接落到
// 渲染显卡那一行，而不是只说一句「去设置找找」。

const GpuHintOffer: React.FC = () => {
    const { t } = useTranslation();
    const [offering, setOffering] = useState(false);
    const [gpuName, setGpuName] = useState('');
    const isDaylight = useThemeSettingsStore(state => state.isDaylight);

    useEffect(() => {
        const api = window.electron;
        if (api?.platform !== 'win32' || !api.getGpuPreferenceState) return undefined;
        if (getStoredBoolean(GPU_HINT_OFFERED_KEY, false)) return undefined;

        let checked = false;
        const offer = async () => {
            if (checked || getStoredBoolean(GPU_HINT_OFFERED_KEY, false)) return;
            checked = true;
            try {
                const state = await api.getGpuPreferenceState?.();
                if (!state?.activeGpu || !shouldOfferGpuHint(state)) return;
                setStoredBoolean(GPU_HINT_OFFERED_KEY, true);
                setGpuName(state.activeGpu);
                setOffering(true);
            } catch (error) {
                console.warn('[GpuHint] could not read the GPU state', error);
            }
        };

        const stopAutomix = useAutomixSettingsStore.subscribe((state, previous) => {
            if (state.automixEnabled && !previous.automixEnabled) void offer();
        });
        const stopSmartBeat = useVisualizerSettingsStore.subscribe((state, previous) => {
            if (state.smartBeat.mode === 'on' && previous.smartBeat.mode !== 'on') void offer();
        });
        return () => {
            stopAutomix();
            stopSmartBeat();
        };
    }, []);

    return (
        <ConfirmDialog
            isOpen={offering}
            title={t('gpuHint.offerTitle')}
            description={t('gpuHint.offerDescription', { gpu: gpuName })}
            confirmText={t('gpuHint.offerConfirm')}
            cancelText={t('gpuHint.offerLater')}
            isDaylight={isDaylight}
            onConfirm={() => {
                setOffering(false);
                useSettingsModalStore.getState().openSettings('options', settingsAnchorSubview('gpuPreference'), null, 'gpuPreference');
            }}
            onClose={() => setOffering(false)}
        />
    );
};

export default GpuHintOffer;
