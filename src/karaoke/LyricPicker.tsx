import React from 'react';
import { Play } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import type { Line } from '../types';

// src/karaoke/LyricPicker.tsx
// K 歌面板的歌词预览选择：滚动只移动这里的高亮，不动播放头。
// 选中行右侧的播放键（或 Enter）才真正跳转，跳转后从该句前 3 秒续播续录。

/** 选中行上下各显示几行。 */
const WINDOW = 2;

type LyricPickerProps = {
    lines: readonly Line[];
    /** 当前选中的行。 */
    index: number;
    onPick: (index: number) => void;
    onConfirm: () => void;
};

const timeLabel = (seconds: number): string => (
    `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`
);

const LyricPicker: React.FC<LyricPickerProps> = ({ lines, index, onPick, onConfirm }) => {
    const { t } = useTranslation();
    const rows: Array<{ rowIndex: number; line: Line }> = [];
    for (let offset = -WINDOW; offset <= WINDOW; offset += 1) {
        const rowIndex = index + offset;
        const line = lines[rowIndex];
        if (line) rows.push({ rowIndex, line });
    }

    return (
        <div className="kstage-pick">
            <div className="kstage-pick-head">
                <span>{t('karaoke.pickHint')}</span>
                <span>{t('karaoke.pickCancel')}</span>
            </div>
            <div className="kstage-pick-list">
                {rows.map(({ rowIndex, line }) => {
                    const picked = rowIndex === index;
                    return (
                        <div
                            key={`${rowIndex}-${line.startTime}`}
                            className={`kstage-pickrow ${picked ? 'on' : ''}`}
                            onClick={() => onPick(rowIndex)}
                        >
                            <span className="t">{timeLabel(line.startTime)}</span>
                            <span className="txt">{line.fullText}</span>
                            {picked && (
                                <button
                                    type="button"
                                    className="go"
                                    title={t('karaoke.pickConfirm')}
                                    aria-label={t('karaoke.pickConfirm')}
                                    onClick={(event) => { event.stopPropagation(); onConfirm(); }}
                                >
                                    <Play size={12} fill="currentColor" />
                                </button>
                            )}
                        </div>
                    );
                })}
            </div>
        </div>
    );
};

export default LyricPicker;
