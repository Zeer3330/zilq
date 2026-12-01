import React from 'react';
import { useTranslation } from 'react-i18next';

// src/karaoke/settle/ExportPanel.tsx
// 完成面板第三步：每种成品一张卡（点击即导出），MV 单独走录制进度；下面是保存作品。
// 只收状态与回调，落盘与转码逻辑仍在 KaraokeStage（它拿得到 result.wav 与 stems.vocal）。

export type ExportNote = { kind: 'ok' | 'error'; text: string };

type ExportFormat = 'wav' | 'flac' | 'mp3' | 'm4a';

type Props = {
    hasMix: boolean;
    hasVocal: boolean;
    exporting: string | null;
    mvProgress: number | null;
    note: ExportNote | null;
    onExport: (format: ExportFormat) => void;
    onVocal: () => void;
    onMv: () => void;
};

const FORMATS: Array<{ id: ExportFormat; title: string; desc: string }> = [
    { id: 'wav', title: 'WAV', desc: 'karaoke.exportWavDesc' },
    { id: 'flac', title: 'FLAC', desc: 'karaoke.exportFlacDesc' },
    { id: 'mp3', title: 'MP3', desc: 'karaoke.exportMp3Desc' },
    { id: 'm4a', title: 'M4A', desc: 'karaoke.exportM4aDesc' },
];

const ExportPanel: React.FC<Props> = ({
    hasMix, hasVocal, exporting, mvProgress, note, onExport, onVocal, onMv,
}) => {
    const { t } = useTranslation();
    return (
        <>
            <section className="kstage-settle-card">
                <div className="kstage-settle-head-row">
                    <span className="ctitle">{t('karaoke.exportFormat')}</span>
                    <span className="cnote">{t('karaoke.exportHint')}</span>
                </div>
                <div className="kstage-export-grid">
                    {FORMATS.map(item => (
                        <button
                            key={item.id}
                            className="kstage-export-card"
                            disabled={!hasMix || exporting !== null}
                            onClick={() => onExport(item.id)}
                        >
                            <b>{item.title}</b>
                            <span>{exporting === item.id ? t('karaoke.exporting') : t(item.desc)}</span>
                        </button>
                    ))}
                    <button
                        className="kstage-export-card"
                        disabled={!hasVocal || exporting !== null}
                        onClick={onVocal}
                    >
                        <b>{t('karaoke.exportVocal')}</b>
                        <span>{exporting === 'vocal' ? t('karaoke.exporting') : t('karaoke.exportVocalDesc')}</span>
                    </button>
                    <button
                        className="kstage-export-card"
                        disabled={!hasMix || mvProgress !== null}
                        onClick={onMv}
                    >
                        <b>{t('karaoke.exportMv')}</b>
                        <span>{mvProgress === null ? t('karaoke.exportMvDesc') : t('karaoke.mvRecording', { percent: Math.round(mvProgress * 100) })}</span>
                    </button>
                </div>
                {mvProgress !== null && (
                    <div className="kstage-export-progress"><i style={{ width: `${Math.round(mvProgress * 100)}%` }} /></div>
                )}
                {note && (
                    <div className={`kstage-settle-note wide${note.kind === 'error' ? ' bad' : ''}`}>
                        {note.kind === 'ok' ? `${t('karaoke.exportSaved')} ${note.text}` : note.text}
                    </div>
                )}
            </section>
        </>
    );
};

export default ExportPanel;
