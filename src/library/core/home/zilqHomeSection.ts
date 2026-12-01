import { create } from 'zustand';
import { LOCAL_HOME_SECTIONS, localHomeSectionOfRow, type LocalHomeRow } from './localHomeModel';

// src/library/core/home/zilqHomeSection.ts
// 首页 Zilq 的二级分区：前面两项是 Zilq 自己的数据（聚合歌单、速记簿标签），后面三项是本地曲库
// （单曲、专辑、歌手，原「本地」页的三个分区）。网格与 Bravais 共用这一个选择（换样式不丢），
// 选择存进 zilq_home_section，重开回到上次那一项。
// 「本地」不再是单独的一级页：它停在哪一行仍由应用的本地导航状态（activeRow）记着，供 TUI 与集合页回落；
// 本地分区的行号与它一一对应（localRowOfZilqSection / zilqSectionOfLocalRow）。

export type ZilqHomeSection = 'playlists' | 'tags' | 'songs' | 'albums' | 'artists';
/** 这一项属于 Zilq 自己的数据，还是本地曲库。 */
export type ZilqHomeSectionFamily = 'zilq' | 'local';

export type ZilqHomeSectionDefinition = {
    key: ZilqHomeSection;
    labelKey: string;
    family: ZilqHomeSectionFamily;
};

export const ZILQ_HOME_SECTIONS: readonly ZilqHomeSectionDefinition[] = [
    { key: 'playlists', labelKey: 'home.foliaSectionPlaylists', family: 'zilq' },
    { key: 'tags', labelKey: 'home.foliaSectionTags', family: 'zilq' },
    { key: 'songs', labelKey: 'localMusic.songs', family: 'local' },
    { key: 'albums', labelKey: 'localMusic.albums', family: 'local' },
    { key: 'artists', labelKey: 'localMusic.artistSection', family: 'local' },
];

export const isZilqHomeSection = (value: string): value is ZilqHomeSection => (
    ZILQ_HOME_SECTIONS.some(section => section.key === value)
);

/**
 * 现在该显示的分区。两个设置各管一族：关掉「Zilq」只剩本地三项（这一页这时只为本地留着），
 * 关掉本地只剩歌单与标签。
 */
export const visibleZilqSections = (showZilq: boolean, showLocal: boolean): readonly ZilqHomeSectionDefinition[] => (
    showZilq && showLocal
        ? ZILQ_HOME_SECTIONS
        : ZILQ_HOME_SECTIONS.filter(section => (section.family === 'zilq' ? showZilq : showLocal))
);

/**
 * 当前选中的分区在这一刻该落到哪一项：它那一族不显示（设置关掉 / 本地不可用）时，
 * 落到还开着的另一族第一项，不改存下的选择。
 */
export const visibleZilqSection = (section: ZilqHomeSection, showZilq: boolean, showLocal: boolean): ZilqHomeSection => {
    if (isZilqLocalSection(section) ? showLocal : showZilq) return section;
    return showZilq ? 'playlists' : 'songs';
};

/** 这一项是本地曲库的三个分区之一（歌单、标签不是）。 */
export const isZilqLocalSection = (section: ZilqHomeSection): section is 'songs' | 'albums' | 'artists' => (
    section === 'songs' || section === 'albums' || section === 'artists'
);

/** 本地分区对应的旧行号（0 单曲、1 专辑、2 歌手）；歌单与标签不是本地分区，返回 null。 */
export const localRowOfZilqSection = (section: ZilqHomeSection): LocalHomeRow | null => (
    isZilqLocalSection(section)
        ? LOCAL_HOME_SECTIONS.find(candidate => candidate.key === section)?.row ?? 0
        : null
);

/** 旧行号对应的分区（迁移旧存档、TUI 与 Zilq 的选择互转）。 */
export const zilqSectionOfLocalRow = (row: number): ZilqHomeSection => localHomeSectionOfRow(row).key;

// 这一层是纯规则（layerBoundaries 的 MODEL 不许 import src/stores），就不借 storagePrimitives 了：
// 只是读写一个字符串，SSR / 隐私模式下读不到时按没有处理。键名直接写在 localStorage 调用处，D507 的扫描才认得出。
const readInitialSection = (): ZilqHomeSection => {
    if (typeof window === 'undefined') return 'playlists';
    try {
        const saved = localStorage.getItem('zilq_home_section');
        if (saved !== null && isZilqHomeSection(saved)) return saved;
        // 升级上来的旧存档把本地当单独一页：停在哪一行接成 Zilq 的本地分区（0 单曲、1 专辑、2 歌手）。
        if (localStorage.getItem('last_home_view_tab') === 'local') {
            const migrated = zilqSectionOfLocalRow(Number(localStorage.getItem('folia_local_music_last_row') ?? 0));
            // 顺手记下来：当前页已经归一成 Zilq，下次启动没有旧页签可读了，只靠这一条认出停在哪一项。
            localStorage.setItem('zilq_home_section', migrated);
            return migrated;
        }
    } catch {
        // 读不到（隐私模式、存储坏了）就落在歌单。
    }
    return 'playlists';
};

type ZilqHomeSectionState = {
    section: ZilqHomeSection;
    setSection: (section: ZilqHomeSection) => void;
};

export const useZilqHomeSectionStore = create<ZilqHomeSectionState>(set => ({
    section: readInitialSection(),
    setSection: section => {
        set({ section });
        if (typeof window === 'undefined') return;
        try {
            localStorage.setItem('zilq_home_section', section);
        } catch {
            // 存不下就算了：选择在这一次运行里仍然有效，和合并前 Folia 的分区一样。
        }
    },
}));
