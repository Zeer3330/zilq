import React from 'react';
import { useTranslation } from 'react-i18next';

import { CustomSelect } from '../../components/shared/CustomSelect';
import type { CustomSelectOption } from '../../components/shared/CustomSelectMenu';
import type { useKaraokeMonitor } from './useKaraokeMonitor';

// src/karaoke/monitor/MonitorDrawer.tsx
// 舞台侧窗的耳返抽屉：设备、开关、音量、延迟补偿。所有文案走 i18n，状态来自 useKaraokeMonitor。

type Monitor = ReturnType<typeof useKaraokeMonitor>;

type Props = {
    monitor: Monitor;
    isDaylight: boolean;
};

const TRIGGER_STYLE: React.CSSProperties = {
    minWidth: 0,
    background: 'rgba(255,255,255,.055)',
    borderColor: 'rgba(255,255,255,.1)',
};
const DAY_TRIGGER_STYLE: React.CSSProperties = {
    minWidth: 0,
    background: 'rgba(20,18,26,.045)',
    borderColor: 'rgba(20,18,26,.12)',
};

const withFallback = (options: CustomSelectOption[], fallback: string): CustomSelectOption[] => (
    options.map(option => (option.value === '' ? { ...option, label: fallback } : option))
);

const MonitorDrawer: React.FC<Props> = ({ monitor, isDaylight }) => {
    const { t } = useTranslation();
    const follow = t('karaoke.monitorFollowSystem');
    const inputs = withFallback(monitor.inputs, follow);
    const outputs = withFallback(monitor.outputs, follow);
    const warn = monitor.speakerBlocking || monitor.wirelessBlocking || monitor.micSwapError
        || monitor.highLatency || !monitor.sinkApplied;
    const triggerStyle = isDaylight ? DAY_TRIGGER_STYLE : TRIGGER_STYLE;
    const blockedTitle = monitor.speakerBlocking
        ? t('karaoke.monitorSpeakerBlock')
        : monitor.wirelessBlocking
            ? t('karaoke.monitorWirelessBlock')
            : undefined;
    const calibrateHint = monitor.canCalibrate ? t('karaoke.calibrateHint') : t('karaoke.calibrateDisabled');

    return (
        <div className="kstage-drawer km-root">
            <div className="kstage-drawer-head">
                <span>{t('karaoke.monitor')}</span>
                <span>{t('karaoke.monitorHint')}</span>
            </div>

            <button
                className={`km-switch ${monitor.monitorOn ? 'on' : ''} ${monitor.speakerBlocking || monitor.wirelessBlocking ? 'blocked' : ''}`}
                onClick={() => monitor.setMonitorOn(!monitor.monitorOn)}
                title={blockedTitle}
            >
                <i />
                <span>{t('karaoke.headphoneMonitor')}</span>
                <b>{monitor.listening ? t('karaoke.on') : t('karaoke.off')}</b>
            </button>

            <div className="km-line">
                <span className="km-k">{t('karaoke.monitorInput')}</span>
                <CustomSelect
                    value={monitor.inputDeviceId}
                    onChange={monitor.setInputDevice}
                    options={inputs}
                    ariaLabel={t('karaoke.monitorInput')}
                    compact
                    disabled={monitor.calibrating}
                    triggerClassName="km-select-trigger"
                    size="compact"
                    isDaylight={isDaylight}
                    triggerStyle={triggerStyle}
                />
            </div>
            <div className="km-line">
                <span className="km-k">{t('karaoke.monitorOutput')}</span>
                <CustomSelect
                    value={monitor.outputDeviceId}
                    onChange={monitor.setOutputDevice}
                    options={outputs}
                    ariaLabel={t('karaoke.monitorOutput')}
                    compact
                    disabled={monitor.calibrating}
                    triggerClassName="km-select-trigger"
                    size="compact"
                    isDaylight={isDaylight}
                    triggerStyle={triggerStyle}
                />
            </div>

            <div className="km-line">
                <span className="km-k">{t('karaoke.monitorVolume')}</span>
                <input
                    className="kstage-slider"
                    type="range"
                    min="0"
                    max="100"
                    value={monitor.volumePercent}
                    onChange={event => monitor.setVolumePercent(Number(event.target.value))}
                />
                <b className="km-value">{monitor.volumePercent}</b>
            </div>

            <div className="km-line">
                <span className="km-k">{t('karaoke.monitorLatency')}</span>
                <div className="kstage-seg">
                    <button
                        className={monitor.delayMode === 'auto' ? 'on' : ''}
                        onClick={() => monitor.setDelayMode('auto')}
                    >{t('karaoke.monitorAuto')}</button>
                    <button
                        className={monitor.delayMode === 'manual' ? 'on' : ''}
                        onClick={() => monitor.setDelayMode('manual')}
                    >{t('karaoke.monitorManual')}</button>
                </div>
            </div>
            <div className="km-line">
                <span className="km-k" />
                <div className="kstage-stepper">
                    <button onClick={() => monitor.setManualOffsetMs(monitor.manualOffsetMs - 5)}>−</button>
                    <b className={monitor.highLatency ? 'km-hot' : ''}>{monitor.delayMs} ms</b>
                    <button onClick={() => monitor.setManualOffsetMs(monitor.manualOffsetMs + 5)}>+</button>
                </div>
                <span className="km-hint">
                    {t('karaoke.monitorMeasured')} {monitor.latency.totalMs} ms
                </span>
            </div>

            <div className="km-line">
                <span className="km-k" />
                <button
                    className="km-calibrate"
                    title={calibrateHint}
                    disabled={!monitor.canCalibrate || monitor.calibrating}
                    onClick={() => { void monitor.calibrate(); }}
                >
                    {monitor.calibrating ? t('karaoke.calibrating') : t('karaoke.calibrateLatency')}
                </button>
                <span className="km-hint">
                    {monitor.calibrationEntry
                        ? t('karaoke.calibratedAt', { time: new Date(monitor.calibrationEntry.at).toLocaleString() })
                        : ''}
                </span>
            </div>
            {(monitor.calibrationError || !monitor.canCalibrate) && (
                <div className="km-hint km-calibrate-hint">
                    {monitor.calibrationError === 'no-signal'
                        ? t('karaoke.calibrateNoSignal')
                        : monitor.calibrationError === 'error'
                            ? t('karaoke.calibrateFailed')
                            : t('karaoke.calibrateDisabled')}
                </div>
            )}

            <div className="km-line">
                <span className="km-k">{t('karaoke.monitorProcessing')}</span>
                <div className="kstage-seg">
                    {(['auto', 'aec', 'raw'] as const).map(mode => (
                        <button
                            key={mode}
                            className={monitor.processing === mode ? 'on' : ''}
                            onClick={() => monitor.setProcessing(mode)}
                        >{t(`karaoke.monitorProcessing_${mode}`)}</button>
                    ))}
                </div>
            </div>
            <div className="km-line km-status">
                <span className="km-k" />
                <span>
                    {monitor.echoCancellationActive
                        ? t('karaoke.monitorAecOn')
                        : t('karaoke.monitorAecOff')}
                </span>
            </div>

            {warn && (
                <div className="km-warn">
                    {monitor.speakerBlocking
                        ? t('karaoke.monitorSpeakerBlock')
                        : monitor.wirelessBlocking
                            ? t('karaoke.monitorWirelessBlock')
                            : monitor.micSwapError
                                ? t('karaoke.monitorInputFailed')
                                : monitor.highLatency
                                    ? t('karaoke.monitorHighLatency')
                                    : t('karaoke.monitorSinkFailed')}
                </div>
            )}
        </div>
    );
};

export default MonitorDrawer;
