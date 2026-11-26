import { beforeEach, describe, expect, it } from 'vitest';
import { MAX_FAVORITE_COMMANDS, normalizeFavoriteCommandIds } from '@/stores/favoriteCommandPreferences';
import { useSettingsModalStore } from '@/stores/useSettingsModalStore';

// test/unit/stores/favoriteCommandPreferences.test.ts
// The command palette's 「常用命令」 column: the ids it keeps, in the order they were pinned.

describe('favorite command preferences', () => {
    beforeEach(() => {
        useSettingsModalStore.setState({ favoriteCommandIds: [] });
    });

    it('keeps the ids it is given, once each, up to what the column holds', () => {
        expect(normalizeFavoriteCommandIds(['a', 'b', 'a', '', 3, null])).toEqual(['a', 'b']);
        const many = Array.from({ length: MAX_FAVORITE_COMMANDS + 5 }, (_, index) => `c${index}`);
        expect(normalizeFavoriteCommandIds(many)).toHaveLength(MAX_FAVORITE_COMMANDS);
        expect(normalizeFavoriteCommandIds('nope')).toEqual([]);
        expect(normalizeFavoriteCommandIds(undefined)).toEqual([]);
    });

    it('pins in the order pinned, and unpins from either place', () => {
        const store = () => useSettingsModalStore.getState();
        store().toggleFavoriteCommand('playback-prev');
        store().toggleFavoriteCommand('panel-queue');
        expect(store().favoriteCommandIds).toEqual(['playback-prev', 'panel-queue']);
        // 同一张卡再点一次图钉是取消固定。
        store().toggleFavoriteCommand('playback-prev');
        expect(store().favoriteCommandIds).toEqual(['panel-queue']);
        // 右侧栏那条「移除」。
        store().removeFavoriteCommand('panel-queue');
        expect(store().favoriteCommandIds).toEqual([]);
    });
});
