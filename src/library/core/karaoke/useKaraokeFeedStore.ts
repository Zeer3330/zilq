import { create } from 'zustand';
import type { SongResult } from '../../../types';

import { loadKaraokePools, type KaraokePoolStatus } from './karaokeFeed.service';
import { nextBatch, poolsEmpty, type BatchPlan, type KaraokePoolKey, type KaraokePools } from './karaokeFeed';

// src/library/core/karaoke/useKaraokeFeedStore.ts
// 推荐区的会话态：四池内容 + 已发出的批次 + 提前算好的下一批。
// 只有「最近唱过」落盘；这里的东西随进程结束就没了（D501）。

type FeedState = {
    pools: KaraokePools;
    statuses: KaraokePoolStatus[];
    songs: SongResult[];
    /** 与 songs 一一对应的真实来源池（推荐行的「酷狗·我喜欢」等标签读它）。 */
    sources: (KaraokePoolKey | null)[];
    /** 上一批，用来做相邻批去重。 */
    used: SongResult[];
    /** 下一批提前算好，下拉时直接消费，不在滚动路径上做网络请求。 */
    pending: { plan: BatchPlan; cursor: Partial<Record<KaraokePoolKey, number>> } | null;
    status: 'idle' | 'loading' | 'ready' | 'error';
    loadingMore: boolean;
    /** 手动「换一批」重读池缓存。 */
    refresh: () => Promise<void>;
    /** 消费预取批；返回 false 表示没有更多可发。 */
    loadMore: () => void;
};

const EMPTY_STATUS: KaraokePoolStatus[] = [];

export const useKaraokeFeedStore = create<FeedState>((set, get) => ({
    pools: {},
    statuses: EMPTY_STATUS,
    songs: [],
    sources: [],
    used: [],
    pending: null,
    status: 'idle',
    loadingMore: false,

    refresh: async () => {
        set({ status: 'loading', songs: [], sources: [], used: [], pending: null });
        try {
            const { pools, statuses } = await loadKaraokePools();
            if (poolsEmpty(pools)) {
                set({ pools, statuses, status: 'ready', songs: [], sources: [], used: [], pending: null });
                return;
            }
            const first = nextBatch({ pools, used: [], cursor: {} });
            const pending = nextBatch({ pools, used: first.plan.songs, cursor: first.cursor });
            set({
                pools,
                statuses,
                songs: first.plan.songs,
                sources: first.plan.sources,
                used: first.plan.songs,
                pending: { plan: pending.plan, cursor: pending.cursor },
                status: 'ready',
            });
        } catch (error) {
            console.warn('[Karaoke] feed refresh failed', error);
            set({ status: 'error' });
        }
    },

    loadMore: () => {
        const state = get();
        const pending = state.pending;
        if (!pending || state.loadingMore) return;
        set({
            songs: [...state.songs, ...pending.plan.songs],
            sources: [...state.sources, ...pending.plan.sources],
            used: pending.plan.songs,
            loadingMore: true,
        });
        // 先让这一批上屏，再算下一批；滚动时不会因为抽签卡住帧。
        window.setTimeout(() => {
            const next = nextBatch({ pools: get().pools, used: pending.plan.songs, cursor: pending.cursor });
            set({
                pending: { plan: next.plan, cursor: next.cursor },
                loadingMore: false,
            });
        }, 0);
    },
}));
