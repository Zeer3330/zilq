import { describe, expect, it } from 'vitest';
import { orderPlatformNav, platformOrderRank } from '../../../src/components/app/search/searchPlatformNav';

// 洛雪四家平台的导航顺序：酷狗 → 网易云 → QQ 音乐 → 酷我。

const group = (key: string, label: string, rowIndex: number, count: number) => ({ key, label, rowIndex, count });

describe('orderPlatformNav', () => {
    it('orders the four platforms as kugou, netease, qq, kuwo regardless of result order', () => {
        const nav = orderPlatformNav([
            group('kw', '酷我', 30, 8),
            group('tx', 'QQ音乐', 20, 12),
            group('wy', '网易云', 10, 5),
            group('kg', '酷狗', 0, 20),
        ]);
        expect(nav.map(item => item.key)).toEqual(['kg', 'wy', 'tx', 'kw']);
        expect(nav[0]).toMatchObject({ label: '酷狗', rowIndex: 0, count: 20 });
    });

    it('omits platforms not present in the results', () => {
        const nav = orderPlatformNav([
            group('tx', 'QQ音乐', 10, 12),
            group('kg', '酷狗', 0, 20),
        ]);
        expect(nav.map(item => item.key)).toEqual(['kg', 'tx']);
    });

    it('keeps unknown platforms after the known ones in their original order', () => {
        const nav = orderPlatformNav([
            group('bodian', '波点', 40, 3),
            group('kg', '酷狗', 0, 20),
            group('foo', 'Other', 50, 2),
        ]);
        expect(nav.map(item => item.key)).toEqual(['kg', 'bodian', 'foo']);
    });

    it('is case-insensitive on the group key', () => {
        const nav = orderPlatformNav([group('KG', '酷狗', 0, 20), group('Wy', '网易云', 10, 5)]);
        expect(nav.map(item => item.key)).toEqual(['KG', 'Wy']);
    });

    it('returns empty for no groups', () => {
        expect(orderPlatformNav([])).toEqual([]);
    });
});

describe('platformOrderRank', () => {
    it('ranks the four platforms in the same order as the nav', () => {
        expect(platformOrderRank('kg')).toBeLessThan(platformOrderRank('wy'));
        expect(platformOrderRank('wy')).toBeLessThan(platformOrderRank('tx'));
        expect(platformOrderRank('tx')).toBeLessThan(platformOrderRank('kw'));
    });

    it('puts unknown platforms after the known ones and is case-insensitive', () => {
        expect(platformOrderRank('bodian')).toBeGreaterThan(platformOrderRank('kw'));
        expect(platformOrderRank('KG')).toBe(platformOrderRank('kg'));
    });
});
