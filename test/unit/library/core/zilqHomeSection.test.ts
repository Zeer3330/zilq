import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
    ZILQ_HOME_SECTIONS,
    isZilqHomeSection,
    isZilqLocalSection,
    localRowOfZilqSection,
    visibleZilqSection,
    visibleZilqSections,
    zilqSectionOfLocalRow,
} from '@/library/core/home/zilqHomeSection';

// test/unit/library/core/zilqHomeSection.test.ts
// Zilq 的五个分区（本地并进来之后）：顺序与两族、与旧本地行号（activeRow）的互转、设置关掉本地时的回落。

describe('Zilq 的分区', () => {
    it('先是 Zilq 自己的两项（歌单、标签），再接本地的三项（单曲、专辑、歌手）', () => {
        expect(ZILQ_HOME_SECTIONS.map(section => section.key)).toEqual(['playlists', 'tags', 'songs', 'albums', 'artists']);
        expect(ZILQ_HOME_SECTIONS.map(section => section.family)).toEqual(['zilq', 'zilq', 'local', 'local', 'local']);
        expect(ZILQ_HOME_SECTIONS.map(section => section.labelKey)).toEqual([
            'home.foliaSectionPlaylists',
            'home.foliaSectionTags',
            'localMusic.songs',
            'localMusic.albums',
            'localMusic.artistSection',
        ]);
    });

    it('认得出存下的分区，也认得出哪些属于本地曲库', () => {
        expect(isZilqHomeSection('artists')).toBe(true);
        expect(isZilqHomeSection('folders')).toBe(false);
        expect(isZilqLocalSection('songs')).toBe(true);
        expect(isZilqLocalSection('tags')).toBe(false);
    });

    it('本地三项与旧本地页的行号一一对应，越界回到单曲', () => {
        expect(localRowOfZilqSection('songs')).toBe(0);
        expect(localRowOfZilqSection('albums')).toBe(1);
        expect(localRowOfZilqSection('artists')).toBe(2);
        expect(localRowOfZilqSection('playlists')).toBeNull();
        expect(localRowOfZilqSection('tags')).toBeNull();

        expect(zilqSectionOfLocalRow(0)).toBe('songs');
        expect(zilqSectionOfLocalRow(1)).toBe('albums');
        expect(zilqSectionOfLocalRow(2)).toBe('artists');
        expect(zilqSectionOfLocalRow(9)).toBe('songs');
    });

    it('两个开关各管一族：关掉本地只剩歌单与标签，关掉 Zilq 只剩本地三项', () => {
        expect(visibleZilqSections(true, false).map(section => section.key)).toEqual(['playlists', 'tags']);
        expect(visibleZilqSections(false, true).map(section => section.key)).toEqual(['songs', 'albums', 'artists']);
        expect(visibleZilqSections(true, true)).toBe(ZILQ_HOME_SECTIONS);
        expect(visibleZilqSections(false, false)).toEqual([]);
    });

    it('当前项落到还开着的那一族，不改存下的选择', () => {
        expect(visibleZilqSection('albums', true, false)).toBe('playlists');
        expect(visibleZilqSection('artists', true, false)).toBe('playlists');
        expect(visibleZilqSection('albums', true, true)).toBe('albums');
        expect(visibleZilqSection('tags', true, false)).toBe('tags');
        expect(visibleZilqSection('playlists', false, true)).toBe('songs');
        expect(visibleZilqSection('tags', false, true)).toBe('songs');
        expect(visibleZilqSection('artists', false, true)).toBe('artists');
    });
});

describe('Zilq 的分区（首次进入）', () => {
    const entries = new Map<string, string>();
    const storage = {
        getItem: (key: string) => (entries.has(key) ? entries.get(key)! : null),
        setItem: (key: string, value: string) => { entries.set(key, String(value)); },
        removeItem: (key: string) => { entries.delete(key); },
        clear: () => entries.clear(),
        key: (index: number) => Array.from(entries.keys())[index] ?? null,
        get length() { return entries.size; },
    };

    beforeEach(() => {
        entries.clear();
        vi.resetModules();
        vi.stubGlobal('window', {});
        vi.stubGlobal('localStorage', storage);
    });
    afterEach(() => vi.unstubAllGlobals());

    it('上次停在本地页的第 2 行（歌手）时落到歌手，并把选择记下来', async () => {
        entries.set('last_home_view_tab', 'local');
        entries.set('folia_local_music_last_row', '2');
        const mod = await import('@/library/core/home/zilqHomeSection');
        expect(mod.useZilqHomeSectionStore.getState().section).toBe('artists');
        // 当前页已经归一成 Zilq，下次启动只靠这一条认出停在哪一项。
        expect(entries.get('zilq_home_section')).toBe('artists');
    });

    it('存过分区时按存的那一项，旧存档不参与', async () => {
        entries.set('zilq_home_section', 'tags');
        entries.set('last_home_view_tab', 'local');
        entries.set('folia_local_music_last_row', '1');
        const mod = await import('@/library/core/home/zilqHomeSection');
        expect(mod.useZilqHomeSectionStore.getState().section).toBe('tags');
        expect(entries.get('zilq_home_section')).toBe('tags');
    });

    it('什么都没有时落在歌单', async () => {
        const mod = await import('@/library/core/home/zilqHomeSection');
        expect(mod.useZilqHomeSectionStore.getState().section).toBe('playlists');
    });
});
