import React, { useMemo } from 'react';
import { useTranslation } from 'react-i18next';

import type { Line } from '../../types';
import type { KaraokeSegmentResult } from '../karaokeTake';
import { lyricLinesOf } from '../pitch';

// src/karaoke/settle/LineScoreList.tsx
// 结算页的逐句成绩：一句一行，序号 / 歌词 / 分数 / 偏在哪儿 / 修音候选勾选。
// 纯展示：勾选态由调用方持有（它在准备成品时要一起传给修音），这里只报 index。

export type LineScoreRow = {
    index: number;
    text: string;
    /** 没唱到的句子没有分数（null），列表里标「未唱」。 */
    segment: KaraokeSegmentResult | null;
};

/** 把段落成绩按歌词行排成表；没唱到的句子也留一行，别让人以为漏了。 */
export const lineScoreRows = (
    lines: readonly Line[],
    segments: readonly KaraokeSegmentResult[],
): LineScoreRow[] => {
    const byIndex = new Map(segments.map(segment => [segment.index, segment]));
    return lyricLinesOf(lines).map(({ line, index }) => ({
        index,
        text: line.fullText,
        segment: byIndex.get(index) ?? null,
    }));
};

const toneOf = (score: number): string => (score >= 80 ? '#6fe3bd' : score >= 60 ? '#ffc46b' : '#e08b84');

const LineScoreList: React.FC<{
    lines: readonly Line[];
    segments: readonly KaraokeSegmentResult[];
    /** 有 onToggle 才出勾选列；checked 里是「要修音」的行。 */
    checked?: ReadonlySet<number>;
    onToggle?: (index: number) => void;
    /** 列表滚动区高度，px。 */
    maxHeight?: number;
    /** 紧凑模式：只留序号 / 歌词 / 分数（修音范围用，不重复下一步已给出的偏项标签）。 */
    compact?: boolean;
}> = ({ lines, segments, checked, onToggle, maxHeight = 190, compact = false }) => {
    const { t } = useTranslation();
    const rows = useMemo(() => lineScoreRows(lines, segments), [lines, segments]);
    if (rows.length === 0) return null;
    return (
        <div className={`kstage-lines${compact ? ' compact' : ''}`} style={{ maxHeight }}>
            {rows.map((row, position) => {
                const segment = row.segment;
                const score = segment ? Math.round(segment.score) : null;
                // 紧凑模式不出标签列，连标签也不算了（清唱列表行数多，别做无用功）。
                const tags: Array<{ text: string; bad?: boolean }> = [];
                if (!compact) {
                    if (!segment) {
                        tags.push({ text: t('karaoke.lineNotSung'), bad: true });
                    } else {
                        if ((segment.completeness ?? 1) < 0.6) tags.push({ text: t('karaoke.lineTagMissed'), bad: true });
                        if (segment.pitch < 0.6) tags.push({ text: t('karaoke.lineTagPitchLow'), bad: true });
                        else if (segment.pitch >= 0.82) tags.push({ text: t('karaoke.lineTagSteady') });
                        if (segment.rhythm < 0.6) tags.push({ text: t('karaoke.lineTagRhythmLate'), bad: true });
                    }
                }
                return (
                    <div className="kstage-line-row" key={`${row.index}-${position}`}>
                        {onToggle && (
                            <input
                                type="checkbox"
                                checked={checked?.has(row.index) ?? false}
                                onChange={() => onToggle(row.index)}
                                aria-label={row.text}
                            />
                        )}
                        <span className="no">{position + 1}</span>
                        <span className="txt" title={row.text}>{row.text}</span>
                        <span className="sc" style={score === null ? undefined : { color: toneOf(score) }}>
                            {score === null ? '–' : score}
                        </span>
                        {!compact && (
                            <span className="tags">
                                {tags.map(tag => (
                                    <span key={tag.text} className={`kstage-tag${tag.bad ? ' bad' : ''}`}>{tag.text}</span>
                                ))}
                            </span>
                        )}
                    </div>
                );
            })}
        </div>
    );
};

export default LineScoreList;
