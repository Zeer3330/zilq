import React from 'react';
import { Activity, AlertTriangle, CheckCircle2, Cpu, Disc3, Film, Music2, Plug, RotateCw, type LucideIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Button, Group, Status, type SettingsGroupDef } from '../modal/settings/kit';
import { isIntegratedGpu } from './gpuHint';
import { HEALTH_ITEM_IDS, type HealthItem, type HealthItemId, type RepairProgress } from './runtimeHealthTypes';
import { useRuntimeHealth } from './useRuntimeHealth';

// src/components/selfcheck/RuntimeHealthPanel.tsx
// 设置 → 帮助 里的运行环境块：列出真实在盘上的组件，能补的模型给一个按钮，其余只说明为什么不能补。
// 扫描是用户主动点的动作，不挂在每次首页渲染上；GPU 的完整信息读取要占 GPU 进程半秒。

const HEALTH: SettingsGroupDef = { id: 'runtimeHealth', titleKey: 'runtimeHealth.title' };

const ICONS: Record<HealthItemId, LucideIcon> = {
    beat_this: Activity,
    htdemucs: Music2,
    mnn: Cpu,
    ffmpeg: Film,
    steamAudio: Disc3,
    sourceMods: Plug,
    gpu: Cpu,
};

const toneOf = (status: HealthItem['status']) => (
    status === 'ok' ? 'ok' : status === 'missing' || status === 'damaged' ? 'warn' : undefined
);

const percent = (progress: RepairProgress) => (
    progress.total > 0 ? Math.min(100, Math.round(progress.received / progress.total * 100)) : 0
);

type RowProps = {
    id: HealthItemId;
    item: HealthItem;
    repairable: boolean;
    repairing: string | null;
    progress: RepairProgress | null;
    onRepair: (id: string) => void;
};

const HealthRow: React.FC<RowProps> = ({ id, item, repairable, repairing, progress, onRepair }) => {
    const { t } = useTranslation();
    const Icon = ICONS[id];
    const busy = repairing === id;
    const gpuWarn = id === 'gpu' && isIntegratedGpu(item.active) && (item.adapters ?? 0) >= 2;
    const detail = item.status === 'unknown' ? ''
        : id === 'gpu' ? (item.active ?? t('runtimeHealth.gpuSoftware'))
            : id === 'sourceMods' ? `${(item.expected ?? 0) - (item.missing?.length ?? 0)}/${item.expected ?? 0}`
                : item.bytes ? `${Math.round(item.bytes / 1e6)} MB` : '';

    return (
        <div data-testid={`runtime-health-${id}`} className="px-4 py-3 first:pt-1 last:pb-1">
            <div className="flex items-start gap-3">
                <Icon size={16} className="mt-0.5 shrink-0 text-[color:var(--st-t2)]" />
                <div className="min-w-0 flex-1">
                    <div className="text-sm leading-5 text-[color:var(--st-t1)]">{t(`runtimeHealth.items.${id}.title`)}</div>
                    <div className="mt-0.5 text-xs leading-[18px] text-[color:var(--st-t2)]">{t(`runtimeHealth.items.${id}.desc`)}</div>
                    {detail && <div className="mt-0.5 truncate text-xs text-[color:var(--st-t3)]" title={detail}>{detail}</div>}
                    {gpuWarn && <div className="mt-0.5 text-xs text-[color:var(--st-t2)]">{t('runtimeHealth.gpuHint')}</div>}
                    {busy && progress?.id === id && (
                        <div className="mt-2 h-1 w-full overflow-hidden rounded bg-[var(--st-line)]">
                            <div className="h-full bg-[color:var(--st-t1)]" style={{ width: `${percent(progress)}%` }} />
                        </div>
                    )}
                </div>
                <div className="flex shrink-0 items-center gap-2">
                    <Status tone={gpuWarn ? 'warn' : toneOf(item.status)}>
                        {gpuWarn ? t('runtimeHealth.gpuWarn') : t(`runtimeHealth.status.${item.status}`)}
                    </Status>
                    {repairable && (
                        <Button onClick={() => onRepair(id)} disabled={repairing !== null}>
                            {busy ? t('runtimeHealth.repairing') : t('runtimeHealth.repair')}
                        </Button>
                    )}
                </div>
            </div>
        </div>
    );
};

const RuntimeHealthPanel: React.FC = () => {
    const { t } = useTranslation();
    const { snapshot, scanning, repairing, progress, error, scan, repair } = useRuntimeHealth();

    return (
        <Group def={HEALTH}>
            <div className="flex items-center justify-between gap-3 px-4 pt-1">
                <span className="text-xs leading-[18px] text-[color:var(--st-t2)]">{t('runtimeHealth.desc')}</span>
                <Button onClick={() => void scan()} disabled={scanning}>
                    <RotateCw size={14} />
                    {scanning ? t('runtimeHealth.scanning') : t('runtimeHealth.rescan')}
                </Button>
            </div>
            {error && (
                <div data-testid="runtime-health-error" className="mx-4 mt-2 flex items-start gap-2 text-xs text-[color:var(--st-t2)]">
                    <AlertTriangle size={14} className="mt-0.5 shrink-0" />
                    <span>{t(error)}</span>
                </div>
            )}
            {snapshot ? (
                <div className="mt-1">
                    {HEALTH_ITEM_IDS.every((id) => {
                        const status = snapshot.components[id].status;
                        return status === 'ok' || status === 'unknown';
                    }) && (
                        <div className="flex items-center gap-2 px-4 py-2 text-xs text-[color:var(--st-t2)]">
                            <CheckCircle2 size={14} />
                            {t('runtimeHealth.allOk')}
                        </div>
                    )}
                    {HEALTH_ITEM_IDS.map((id) => (
                        <HealthRow
                            key={id}
                            id={id}
                            item={snapshot.components[id]}
                            repairable={snapshot.repairable.includes(id)}
                            repairing={repairing}
                            progress={progress}
                            onRepair={(target) => void repair(target)}
                        />
                    ))}
                </div>
            ) : (
                <div className="px-4 py-3 text-xs text-[color:var(--st-t2)]">{t('runtimeHealth.loading')}</div>
            )}
        </Group>
    );
};

export default RuntimeHealthPanel;
