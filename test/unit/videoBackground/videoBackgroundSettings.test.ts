import { describe, expect, it } from 'vitest';
import {
    clampBlur,
    clampCacheLimit,
    clampOffset,
    clampOpacity,
    OPACITY_BOUNDS,
    BLUR_BOUNDS,
    OFFSET_BOUNDS,
    CACHE_LIMIT_BOUNDS,
} from '../../../src/videoBackground/videoBackgroundSettings';
import { songKeyOf } from '../../../src/videoBackground/videoBackgroundStore';

// test/unit/videoBackground/videoBackgroundSettings.test.ts
// 视频背景设置值的夹取范围，以及「一首歌的解析身份」怎么拼。

describe('设置值夹取', () => {
    it('不透明度夹在 0.2~1', () => {
        expect(clampOpacity(0)).toBe(OPACITY_BOUNDS.min);
        expect(clampOpacity(2)).toBe(1);
        expect(clampOpacity(0.6)).toBeCloseTo(0.6);
        expect(clampOpacity(Number.NaN)).toBe(1);
    });

    it('模糊 0~40、偏移 ±5000、缓存上限 100~20000，都取整', () => {
        expect(clampBlur(-5)).toBe(BLUR_BOUNDS.min);
        expect(clampBlur(99)).toBe(BLUR_BOUNDS.max);
        expect(clampOffset(-9999)).toBe(OFFSET_BOUNDS.min);
        expect(clampOffset(120.7)).toBe(121);
        expect(clampCacheLimit(1)).toBe(CACHE_LIMIT_BOUNDS.min);
        expect(clampCacheLimit(999999)).toBe(CACHE_LIMIT_BOUNDS.max);
    });
});

describe('一首歌的解析身份', () => {
    it('用 id + 歌名 + 歌手拼，多歌手的按顺序连起来', () => {
        expect(songKeyOf({
            id: 'abc',
            name: '晴天',
            artists: [{ id: '1', name: '周杰伦' }, { id: '2', name: '某合唱' }],
            album: { id: 'al', name: '叶惠美' },
            durationMs: 269000,
        } as never)).toBe('abc|晴天|周杰伦 / 某合唱');
    });

    it('没有歌时是空串', () => {
        expect(songKeyOf(null)).toBe('');
        expect(songKeyOf(undefined)).toBe('');
    });
});
