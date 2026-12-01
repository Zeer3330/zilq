import type { TFunction } from 'i18next';
import { providerDisplayName } from '../i18n/providerName';
import { rankCandidates } from '../../shared/mvMatch.mjs';
import { omni } from '../services/onlineMusic/omni';
import type { OmniMvItem, OmniProviderId } from '../types/onlineMusic';
import type { VideoBackgroundQuality } from './videoBackgroundSettings';

// src/videoBackground/mvSources.ts
// 挑片面板的来源：B 站走主进程那套 IPC，音乐 MV 经 omni 的 video.mv@1（音源在渲染层取直链，交主进程代理）。
// 这里是宿主侧唯一列出音乐来源顺序的地方（platformNamePlaces 的 list）；别的模块只认来源 id 字符串。

export const BILI_SOURCE = 'bili';

// 用户看到的页签顺序：B 站之后按这个顺序排。声明了 mv 能力才真正出页签。
const MUSIC_SOURCE_ORDER = ['kugou', 'netease', 'qq'] as const satisfies readonly OmniProviderId[];

export interface MvSourceTab {
    id: string;
    label: string;
}

/** 当前真正可用的挑片页签：B 站 + 声明了 mv 能力的音源。 */
export const listMvSourceTabs = (t: TFunction): MvSourceTab[] => {
    const tabs: MvSourceTab[] = [{ id: BILI_SOURCE, label: t('videoBackground.sourceBili') }];
    // 只列用户开着的源：关掉的源不该在挑片面板里能搜，也不该被手选 pin 住。
    const shown = omni.getProviderSummaries();
    for (const id of MUSIC_SOURCE_ORDER) {
        const summary = shown.find(provider => provider.providerId === id);
        if (!summary || !omni.getProviderCapabilities(id).mv) continue;
        tabs.push({ id, label: providerDisplayName(t, summary, summary.shortName) });
    }
    return tabs;
};

/** 存在一个 id 里：来源 + 那个来源自己的 MV id。 */
export const mvIdOf = (source: string, id: string): string => `${source}:${id}`;

/** 老数据是裸 BV（B 站），新的带来源前缀（`source:id`）。 */
export const parseMvId = (value: string): { source: string; id: string } => {
    const raw = String(value || '').trim();
    const cut = raw.indexOf(':');
    return cut > 0 ? { source: raw.slice(0, cut), id: raw.slice(cut + 1) } : { source: BILI_SOURCE, id: raw };
};

/** 画质设置是档位名，omni 的 `quality` 是高度上限。 */
export const qualityHeightOf = (quality: VideoBackgroundQuality): number => ({
    '480p': 480, '720p': 720, '1080p': 1080, '1080p60': 1080, '4k': 2160,
})[quality];

/** 打分用的入参：当前正在放的歌，以及是否忽略大小写。 */
export interface MvMatchWant {
    title: string;
    artist: string;
    durationMs: number;
    ignoreCase: boolean;
}

/**
 * 音源搜到的 MV 换成挑片面板的候选。打分和 B 站共用 shared/mvMatch 那套规则：
 * 歌手数组当署名、毫秒时长换秒、热度当播放数，再按总分排序。
 * nameHit 只作展示（哪条歌名真命中），不在这里过滤——挑片面板要让用户看到全部候选手选。
 */
export const candidatesOf = (source: string, items: OmniMvItem[], want: MvMatchWant): VideoBackgroundCandidate[] => {
    const ranked = rankCandidates<OmniMvItem & { author: string; duration: number; play: number }>(
        items.map(mv => ({
            ...mv,
            author: mv.artists.join(' / '),
            duration: Math.round((mv.durationMs || 0) / 1000),
            play: mv.playCount || 0,
        })),
        want,
    );
    return ranked.map(({ item: mv, score }) => ({
        bvid: mvIdOf(source, mv.id),
        source,
        title: mv.title,
        author: mv.artists.join(' / '),
        cover: mv.coverUrl || '',
        durationSec: Math.round((mv.durationMs || 0) / 1000),
        score: Math.round(score.total),
        nameScore: Math.round(score.name),
        artistScore: Math.round(score.artist),
        nameHit: score.nameHit,
        artistHit: score.artistHit,
        artistSource: score.artistSource,
    }));
};
