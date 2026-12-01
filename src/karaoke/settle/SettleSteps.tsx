import React from 'react';
import { useTranslation } from 'react-i18next';

// src/karaoke/settle/SettleSteps.tsx
// 完成面板的三步流导航：成绩 → 混音 → 导出。只管「现在在哪一步」，内容仍由 KaraokeStage 装配，
// 不把音频链和状态塞进这个展示组件。
export type SettleStep = 1 | 2 | 3;

const STEPS: { id: SettleStep; label: string }[] = [
    { id: 1, label: 'karaoke.settleStepScore' },
    { id: 2, label: 'karaoke.settleStepMix' },
    { id: 3, label: 'karaoke.settleStepExport' },
];

const SettleSteps: React.FC<{ step: SettleStep; onChange: (step: SettleStep) => void }> = ({ step, onChange }) => {
    const { t } = useTranslation();
    return (
        <div className="kstage-seg kstage-settle-steps" role="tablist" aria-label={t('karaoke.settleSteps')}>
            {STEPS.map(item => (
                <button
                    key={item.id}
                    role="tab"
                    aria-selected={step === item.id}
                    className={step === item.id ? 'on' : ''}
                    onClick={() => onChange(item.id)}
                >{t(item.label)}</button>
            ))}
        </div>
    );
};

export default SettleSteps;
