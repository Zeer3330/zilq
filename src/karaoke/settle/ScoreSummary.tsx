import React from 'react';
import { useTranslation } from 'react-i18next';

import type { Line } from '../../types';
import type { KaraokeSegmentResult } from '../karaokeTake';
import { gradeOf } from '../scoring';
import LineScoreList from './LineScoreList';
import ScoreRadar, { scoreAverages } from './ScoreRadar';

// src/karaoke/settle/ScoreSummary.tsx
// 完成面板第一步：总分 / 等级 / 五维 / 逐句成绩（含修音候选勾选）。
// 只读 result 与会话里的勾选态，不碰音频链；勾选结果由 KaraokeStage 带给修音与准备阶段。

const GRADE_TONE: Record<string, string> = {
    S: '#ffd98a', A: '#8fd0e8', B: '#6fe3bd', C: '#ffc46b', D: '#e08b84',
};

const AXIS_KEYS = [
    ['pitch', 'karaoke.pitch'],
    ['rhythm', 'karaoke.rhythm'],
    ['completeness', 'karaoke.completeness'],
    ['breath', 'karaoke.breath'],
    ['technique', 'karaoke.technique'],
] as const;

const ScoreSummary: React.FC<{
    total: number;
    bestCombo: number;
    segments: readonly KaraokeSegmentResult[];
    lines: readonly Line[];
    accent: string;
    /** 勾选 = 要修音的行。 */
    repairLines: ReadonlySet<number>;
    onToggleRepair: (index: number) => void;
    /** 修音强度为 0 时勾选暂不生效，给一句提示。 */
    pitchCorrect: number;
}> = ({ total, bestCombo, segments, lines, accent, repairLines, onToggleRepair, pitchCorrect }) => {
    const { t } = useTranslation();
    const grade = total > 0 ? gradeOf(total) : null;
    const averages = scoreAverages(segments);
    const averageScore = segments.length
        ? segments.reduce((sum, segment) => sum + segment.score, 0) / segments.length
        : 0;
    return (
        <>
            <section className="kstage-settle-card">
                <div className="kstage-summary">
                    <div className="kstage-bign">
                        <b>{Math.round(total)}</b>
                        <span>{t('karaoke.totalScore')}</span>
                        <em style={grade ? { color: GRADE_TONE[grade] } : undefined}>{grade ?? '–'}</em>
                    </div>
                    <div className="kstage-dimlist">
                        {AXIS_KEYS.map(([key, label], index) => (
                            <div className="row" key={key}>
                                <span className="k">{t(label)}</span>
                                <span className="bar">
                                    <i style={{ width: `${Math.round(averages[index] * 100)}%`, background: accent }} />
                                </span>
                                <span className="v">{Math.round(averages[index] * 100)}</span>
                            </div>
                        ))}
                        <div className="kstage-summary-facts">
                            <span>{t('karaoke.bestCombo')} <b>{bestCombo}</b></span>
                            <span>{t('karaoke.segmentCount')} <b>{segments.length}</b></span>
                            <span>{t('karaoke.averageSegment')} <b>{averageScore.toFixed(1)}</b></span>
                        </div>
                    </div>
                    <ScoreRadar segments={segments} accent={accent} />
                </div>
            </section>
            <section className="kstage-settle-card">
                <div className="kstage-settle-head-row">
                    <span className="ctitle">{t('karaoke.lineScores')}</span>
                    <span className="cnote">
                        {pitchCorrect > 0 ? t('karaoke.lineScoreHint') : t('karaoke.lineScoreHintOff')}
                    </span>
                </div>
                <LineScoreList
                    lines={lines}
                    segments={segments}
                    checked={repairLines}
                    onToggle={onToggleRepair}
                />
            </section>
        </>
    );
};

export default ScoreSummary;
