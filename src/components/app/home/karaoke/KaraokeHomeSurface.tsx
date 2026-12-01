import React, { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';

import { readKaraokeRecent, type KaraokeRecentEntry } from '../../../../karaoke/karaokeRecent';
import { playKaraokeSong } from '../../../../karaoke/karaokePlayPort';
import { useKaraokeStore } from '../../../../karaoke/useKaraokeStore';
import { searchKaraokeSongs, type KaraokeSearchHit } from '../../../../library/core/karaoke/karaokeFeed.service';
import { useKaraokeFeedStore } from '../../../../library/core/karaoke/useKaraokeFeedStore';
import { omni } from '../../../../services/onlineMusic/omni';
import { providerDisplayName } from '../../../../i18n/providerName';
import type { SongResult } from '../../../../types';
import type { OmniProviderId } from '../../../../types/onlineMusic';
import KaraokeFeedRow, { KARAOKE_POOL_LABEL_KEYS } from './KaraokeFeedRow';
import KaraokeRecentCards from './KaraokeRecentCards';

// src/components/app/home/karaoke/KaraokeHomeSurface.tsx
// 一级 K 歌组的「首页」：搜索 / 最近唱过 / 四池推荐。
// 数据都在 core/karaoke，进入 K 歌只走 karaokePlayPort（先载入播放器，再开会话）。
import './karaokeHome.css';

// 平台增减、音源启用状态变化都经这一对通知：HMR 或音源模组晚启动时，胶囊与筛选不会停在空列表上。
const subscribeProviders = (listener: () => void) => omni.subscribeProviders(listener);
const getProviderRegistryVersion = () => omni.getProviderRegistryVersion();

const SongRows: React.FC<{
    songs: readonly SongResult[];
    busyKey: string | null;
    onPick: (song: SongResult, sing: boolean) => void;
}> = ({ songs, busyKey, onPick }) => (
    <div className="kfeed-list">
        {songs.map((song, index) => (
            <KaraokeFeedRow
                key={`${song.id}-${index}`}
                song={song}
                busy={busyKey === String(song.id)}
                onSing={() => onPick(song, true)}
                onPlay={() => onPick(song, false)}
            />
        ))}
    </div>
);

const KaraokeHomeSurface: React.FC = () => {
    const { t } = useTranslation();
    const karaokeActive = useKaraokeStore(state => state.karaokeActive);
    const [recent, setRecent] = useState<KaraokeRecentEntry[]>(() => readKaraokeRecent());
    const [query, setQuery] = useState('');
    const [results, setResults] = useState<KaraokeSearchHit[]>([]);
    const [searching, setSearching] = useState(false);
    const [searched, setSearched] = useState(false);
    /** 结果里的二级导航：空串是「全部」，其余按平台筛。只筛已拿到的结果，不再发请求。 */
    const [resultProvider, setResultProvider] = useState<OmniProviderId>('');
    const [busyKey, setBusyKey] = useState<string | null>(null);
    const [notice, setNotice] = useState<string | null>(null);
    const sentinelRef = useRef<HTMLDivElement | null>(null);
    /** 只认最后一次查询的结果：慢的那次回来不能覆盖新词的结果。 */
    const searchSeqRef = useRef(0);

    const songs = useKaraokeFeedStore(state => state.songs);
    const sources = useKaraokeFeedStore(state => state.sources);
    const statuses = useKaraokeFeedStore(state => state.statuses);
    const status = useKaraokeFeedStore(state => state.status);
    const pending = useKaraokeFeedStore(state => state.pending);
    const loadingMore = useKaraokeFeedStore(state => state.loadingMore);
    const refresh = useKaraokeFeedStore(state => state.refresh);
    const loadMore = useKaraokeFeedStore(state => state.loadMore);

    const registryVersion = useSyncExternalStore(subscribeProviders, getProviderRegistryVersion);
    /** 平台名跟着语言与音源文本走。每次现读：音源模组的名字是 getter，晚了就绪时缓存会一直停在 key 上。 */
    const nameOf = useCallback((id: OmniProviderId): string => {
        const summary = omni.getProviderSummaries().find(item => item.providerId === id);
        return summary ? providerDisplayName(t, summary, id) : id;
    }, [registryVersion, t]);

    // 会话开始/结束都重读一次：唱完一场退出，首页的「最近唱过」立刻就有这一首。
    useEffect(() => {
        setRecent(readKaraokeRecent());
    }, [karaokeActive]);

    useEffect(() => {
        void refresh();
    }, [refresh]);

    // 搜索：输入停止 300ms 才查，一次查所有能搜的平台；换词就回到「全部」，旧筛选不套在新结果上。
    useEffect(() => {
        const text = query.trim();
        if (!text) {
            searchSeqRef.current += 1;
            setResults([]);
            setSearched(false);
            setSearching(false);
            setResultProvider('');
            return;
        }
        setSearching(true);
        const seq = searchSeqRef.current + 1;
        searchSeqRef.current = seq;
        const timer = window.setTimeout(() => {
            searchKaraokeSongs('', text)
                .then((rows) => {
                    if (seq !== searchSeqRef.current) return;
                    setResults(rows);
                    setSearched(true);
                    setResultProvider('');
                })
                .catch(() => {
                    if (seq !== searchSeqRef.current) return;
                    setResults([]);
                    setSearched(true);
                    setResultProvider('');
                })
                .finally(() => {
                    if (seq === searchSeqRef.current) setSearching(false);
                });
        }, 300);
        return () => window.clearTimeout(timer);
    }, [query]);

    // 预取批已经算好：哨兵进视口只消费内存，不在滚动路径上发网络请求。
    const hasMore = Boolean(pending?.plan.songs.length);
    useEffect(() => {
        const node = sentinelRef.current;
        if (!node || !hasMore) return;
        const observer = new IntersectionObserver(entries => {
            if (entries.some(entry => entry.isIntersecting)) loadMore();
        }, { rootMargin: '240px' });
        observer.observe(node);
        return () => observer.disconnect();
    }, [hasMore, loadMore, songs.length]);

    /** 每个平台命中几首：二级导航按它出按钮，没有结果的平台不占位置。 */
    const resultGroups = useMemo(() => {
        const counts = new Map<OmniProviderId, number>();
        results.forEach((hit) => {
            counts.set(hit.provider, (counts.get(hit.provider) ?? 0) + 1);
        });
        return [...counts.entries()].sort((a, b) => b[1] - a[1]);
    }, [results]);
    const shownResults = useMemo(
        () => (resultProvider ? results.filter(hit => hit.provider === resultProvider) : results),
        [resultProvider, results],
    );

    const pick = useCallback(async (song: SongResult, sing: boolean) => {
        setBusyKey(String(song.id));
        setNotice(null);
        try {
            const ok = await playKaraokeSong(song, sing);
            if (!ok) setNotice(t('karaoke.previewFailed'));
        } catch (error) {
            console.warn('[Karaoke] play from home failed', error);
            setNotice(t('karaoke.previewFailed'));
        } finally {
            setBusyKey(null);
        }
    }, [t]);

    const loginPools = useMemo(() => statuses.filter(state => state.state === 'login').length, [statuses]);
    const failedPools = useMemo(() => statuses.filter(state => state.state === 'error'), [statuses]);

    return (
        <div className="khome-root" data-testid="karaoke-home">
            <div className="khome-searchpill">
                <span aria-hidden="true">⌕</span>
                <input
                    value={query}
                    onChange={event => setQuery(event.target.value)}
                    placeholder={t('karaoke.navSearchPlaceholder')}
                    aria-label={t('karaoke.navSearchPlaceholder')}
                />
            </div>
            {query.trim() !== '' && (
                <section className="khome-block">
                    <div className="khome-head">
                        <h3>{searching ? t('karaoke.searching') : `${t('karaoke.navSearchPlaceholder')} · ${query.trim()}`}</h3>
                    </div>
                    {/* 二级导航：聚合搜索把各平台的结果合在一列里，这里按平台筛选、顺带给出各平台命中数。 */}
                    {results.length > 0 && (
                        <div className="khome-pills khome-result-tabs" role="tablist" aria-label={t('karaoke.searchPlatformFilter')}>
                            <button
                                role="tab"
                                aria-selected={resultProvider === ''}
                                className={resultProvider === '' ? 'active' : ''}
                                onClick={() => setResultProvider('')}
                            >
                                {t('karaoke.searchAll')}<span className="khome-count">{results.length}</span>
                            </button>
                            {resultGroups.map(([id, count]) => (
                                <button
                                    key={id}
                                    role="tab"
                                    aria-selected={resultProvider === id}
                                    className={resultProvider === id ? 'active' : ''}
                                    onClick={() => setResultProvider(id)}
                                >
                                    {nameOf(id)}<span className="khome-count">{count}</span>
                                </button>
                            ))}
                        </div>
                    )}
                    {results.length > 0 ? (
                        <SongRows songs={shownResults.map(hit => hit.song)} busyKey={busyKey} onPick={pick} />
                    ) : searched ? (
                        <p className="khome-empty">{t('karaoke.searchNoResults')}</p>
                    ) : null}
                </section>
            )}
            {notice && <p className="khome-notice">{notice}</p>}

            <section className="khome-block">
                <h3>{t('karaoke.navRecent')}</h3>
                {recent.length === 0 ? (
                    <p className="khome-empty">{t('karaoke.navEmpty')}</p>
                ) : (
                    <KaraokeRecentCards entries={recent} busyKey={busyKey} onPick={pick} />
                )}
            </section>

            <section className="khome-block">
                <div className="khome-head">
                    <h3>{t('karaoke.navFeed')}</h3>
                    <button onClick={() => void refresh()} disabled={status === 'loading'}>
                        {t('karaoke.feedRefresh')}
                    </button>
                </div>
                {loginPools > 0 && <p className="khome-empty">{t('karaoke.feedLoginHint')}</p>}
                {failedPools.length > 0 && songs.length > 0 && (
                    <p className="khome-empty" data-testid="karaoke-feed-partial-failed">
                        {t('karaoke.feedPartialFailed', {
                            pools: failedPools.map(state => t(KARAOKE_POOL_LABEL_KEYS[state.key])).join('、'),
                        })}
                    </p>
                )}
                {songs.length > 0 ? (
                    <SongRows songs={songs} busyKey={busyKey} onPick={pick} />
                ) : status === 'loading' ? (
                    <p className="khome-empty">{t('karaoke.feedLoading')}</p>
                ) : status === 'error' ? (
                    <p className="khome-empty">{t('karaoke.feedLoadFailed')}</p>
                ) : (
                    <p className="khome-empty">{t('karaoke.feedEmpty')}</p>
                )}
                <div ref={sentinelRef} className="kfeed-sentinel" aria-hidden="true" />
                {loadingMore && <p className="khome-empty">{t('karaoke.feedPrefetch')}</p>}
            </section>
        </div>
    );
};

export default KaraokeHomeSurface;
