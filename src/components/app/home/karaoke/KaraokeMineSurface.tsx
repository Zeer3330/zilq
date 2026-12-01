import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import ConfirmDialog from '../../../shared/ConfirmDialog';
import { aggregateTakeStats, formatTakeDuration } from '../../../../karaoke/karaokeTakeStats';
import { useKaraokeStore } from '../../../../karaoke/useKaraokeStore';

// src/components/app/home/karaoke/KaraokeMineSurface.tsx
// C3：「我的」——统计卡由 take 元数据聚合，作品列表只读主进程 IPC；删除走危险确认。
// 会话结束回到这里时重新读一次列表（保存发生在结算页）。

type ExportFormat = 'wav' | 'flac' | 'mp3' | 'm4a';

const KaraokeMineSurface: React.FC = () => {
    const { t } = useTranslation();
    const karaokeActive = useKaraokeStore(state => state.karaokeActive);
    const [takes, setTakes] = useState<KaraokeTakeSummary[]>([]);
    const [loading, setLoading] = useState(true);
    const [pendingDelete, setPendingDelete] = useState<KaraokeTakeSummary | null>(null);
    const [notice, setNotice] = useState<string | null>(null);
    const [formats, setFormats] = useState<Record<string, ExportFormat>>({});
    const audioRef = useRef<HTMLAudioElement | null>(null);
    const objectUrlRef = useRef<string | null>(null);

    const reload = useCallback(async () => {
        if (!window.electron?.listKaraokeTakes) {
            setLoading(false);
            return;
        }
        try {
            setTakes(await window.electron.listKaraokeTakes());
        } catch (error) {
            console.warn('[Karaoke] list takes failed', error);
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => { void reload(); }, [reload, karaokeActive]);
    useEffect(() => () => {
        audioRef.current?.pause();
        if (objectUrlRef.current) URL.revokeObjectURL(objectUrlRef.current);
    }, []);

    const stats = useMemo(() => aggregateTakeStats(takes), [takes]);
    const cards = [
        { label: t('karaoke.navSungCount'), value: String(stats.count) },
        { label: t('karaoke.navAverageScore'), value: stats.count ? stats.averageScore.toFixed(1) : '—' },
        { label: t('karaoke.bestCombo'), value: stats.count ? String(stats.bestCombo) : '—' },
        { label: t('karaoke.navTotalDuration'), value: formatTakeDuration(stats.totalDurationMs) },
    ];

    const preview = useCallback(async (id: string) => {
        if (!window.electron?.readKaraokeTakeWav) return;
        try {
            const bytes = await window.electron.readKaraokeTakeWav(id);
            audioRef.current?.pause();
            if (objectUrlRef.current) URL.revokeObjectURL(objectUrlRef.current);
            const url = URL.createObjectURL(new Blob([bytes], { type: 'audio/wav' }));
            objectUrlRef.current = url;
            const audio = new Audio(url);
            audioRef.current = audio;
            await audio.play();
        } catch (error) {
            console.warn('[Karaoke] preview take failed', error);
            setNotice(t('karaoke.previewFailed'));
        }
    }, [t]);

    const exportTake = useCallback(async (take: KaraokeTakeSummary) => {
        if (!window.electron?.readKaraokeTakeWav || !window.electron?.exportKaraokeTake) return;
        try {
            const format = formats[take.id] ?? 'mp3';
            const wav = await window.electron.readKaraokeTakeWav(take.id);
            const result = await window.electron.exportKaraokeTake({ id: take.id, wav, format });
            setNotice(`${t('karaoke.exportDone')} ${result.filePath}`);
        } catch (error) {
            console.warn('[Karaoke] export saved take failed', error);
            setNotice(String(error));
        }
    }, [formats, t]);

    const confirmDelete = useCallback(async () => {
        const target = pendingDelete;
        if (!target || !window.electron?.deleteKaraokeTake) return;
        try {
            await window.electron.deleteKaraokeTake(target.id);
            setTakes(current => current.filter(take => take.id !== target.id));
        } catch (error) {
            console.warn('[Karaoke] delete take failed', error);
        } finally {
            setPendingDelete(null);
        }
    }, [pendingDelete]);

    return (
        <div className="khome-root" data-testid="karaoke-mine">
            <section className="khome-block">
                <h3>{t('karaoke.navMineStats')}</h3>
                <div className="khome-stats">
                    {cards.map(card => (
                        <div key={card.label} className="khome-stat"><span>{card.value}</span><small>{card.label}</small></div>
                    ))}
                </div>
            </section>
            <section className="khome-block">
                <h3>{t('karaoke.navSavedWork')}</h3>
                {notice && <p className="khome-notice">{notice}</p>}
                {takes.length === 0 ? (
                    <p className="khome-empty">{loading ? t('karaoke.feedLoading') : t('karaoke.mineNoWorks')}</p>
                ) : (
                    <div className="kfeed-list">
                        {takes.map(take => (
                            <div key={take.id} className="kfeed-row kfeed-row-take" data-testid="karaoke-take-row">
                                <span className="kfeed-take-title">{take.songTitle || take.id}</span>
                                <span className="kfeed-artist">{take.artist}</span>
                                <span className="kfeed-source">{Math.round(take.score)} · {formatTakeDuration(take.durationMs)}</span>
                                <button className="kfeed-action" onClick={() => void preview(take.id)} disabled={!take.hasWav}>
                                    {t('karaoke.minePreview')}
                                </button>
                                <select
                                    className="kfeed-select"
                                    value={formats[take.id] ?? 'mp3'}
                                    onChange={event => setFormats(current => ({ ...current, [take.id]: event.target.value as ExportFormat }))}
                                    aria-label={t('karaoke.mineExport')}
                                >
                                    {(['mp3', 'wav', 'flac', 'm4a'] as const).map(format => <option key={format} value={format}>{format.toUpperCase()}</option>)}
                                </select>
                                <button className="kfeed-action" onClick={() => void exportTake(take)} disabled={!take.hasWav}>
                                    {t('karaoke.mineExport')}
                                </button>
                                <button className="kfeed-action" onClick={() => setPendingDelete(take)}>
                                    {t('karaoke.mineDelete')}
                                </button>
                            </div>
                        ))}
                    </div>
                )}
            </section>
            <section className="khome-block">
                <h3>{t('karaoke.navPracticePlan')}</h3>
                <p className="khome-empty">{t('karaoke.navComingSoon')}</p>
            </section>
            <ConfirmDialog
                isOpen={pendingDelete !== null}
                title={t('karaoke.mineDelete')}
                description={t('karaoke.mineConfirmDelete')}
                confirmVariant="danger"
                onConfirm={() => void confirmDelete()}
                onClose={() => setPendingDelete(null)}
            />
        </div>
    );
};

export default KaraokeMineSurface;
