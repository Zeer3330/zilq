import React from 'react';
import { useTranslation } from 'react-i18next';

import type { KaraokeSegmentResult } from '../karaokeTake';

// src/karaoke/settle/ScoreRadar.tsx
// 结算页五维雷达：从 KaraokeStage 抽出的纯展示组件，一次性 SVG，不进帧循环。
// 五维的取分与 karaoke/scoring.ts 的 SCORE_WEIGHTS 同名同义；这里只求各段的均值，不改分。
// 轴上也标出数值（界面 0–100），免得雷达形状看着像但不给结论。

const SCORE_AXES = [
    { key: 'pitch', label: 'karaoke.pitch' },
    { key: 'rhythm', label: 'karaoke.rhythm' },
    { key: 'completeness', label: 'karaoke.completeness' },
    { key: 'breath', label: 'karaoke.breath' },
    { key: 'technique', label: 'karaoke.technique' },
] as const;

/** 各维均值（0..1）；没有段时全 0。 */
export const scoreAverages = (segments: readonly KaraokeSegmentResult[]): number[] => SCORE_AXES.map(({ key }) => {
    const own = segments.map(segment => segment[key] ?? 0);
    return own.length ? own.reduce((sum, value) => sum + value, 0) / own.length : 0;
});

const ScoreRadar: React.FC<{
    segments: readonly KaraokeSegmentResult[];
    accent: string;
    /** 画布边长；结算卡变宽后默认 172。 */
    size?: number;
}> = ({ segments, accent, size = 172 }) => {
    const { t } = useTranslation();
    const center = size / 2;
    const radius = size * 0.33;
    const values = scoreAverages(segments);
    const pointAt = (index: number, value: number) => {
        const angle = -Math.PI / 2 + (index / SCORE_AXES.length) * Math.PI * 2;
        const r = radius * Math.max(0, Math.min(1, value));
        return [center + Math.cos(angle) * r, center + Math.sin(angle) * r] as const;
    };
    const grid = [0.33, 0.66, 1].map(scale => SCORE_AXES
        .map((_, index) => pointAt(index, scale).join(','))
        .join(' '));
    const polygon = SCORE_AXES.map((_, index) => pointAt(index, values[index]).join(',')).join(' ');
    return (
        <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="kstage-radar">
            {grid.map((points, index) => (
                <polygon key={index} points={points} fill="none" stroke="rgba(255,255,255,0.12)" strokeWidth="1" />
            ))}
            {SCORE_AXES.map((axis, index) => {
                const [x, y] = pointAt(index, 1);
                return <line key={axis.key} x1={center} y1={center} x2={x} y2={y} stroke="rgba(255,255,255,0.1)" />;
            })}
            <polygon points={polygon} fill={`${accent}33`} stroke={accent} strokeWidth="2" />
            {SCORE_AXES.map((axis, index) => {
                const [x, y] = pointAt(index, 1.26);
                return (
                    <text
                        key={axis.key}
                        x={x}
                        y={y}
                        fill="rgba(255,255,255,0.62)"
                        fontSize="9"
                        textAnchor="middle"
                        dominantBaseline="middle"
                    >
                        {t(axis.label)}
                    </text>
                );
            })}
        </svg>
    );
};

export default ScoreRadar;
