import { describe, expect, it } from 'vitest';
import { firstSuccess, mapLimit, mapLimitResult } from '../../../sources/lxmusic/main/asyncUtils';

// sources/lxmusic/main/asyncUtils.ts 的并发底座：探测/补档/取流都靠它限量并发。
// 这里锁住三件事：输出保序、并发有上限、单个失败不拖垮整批。

describe('mapLimit', () => {
    it('keeps results in input order even when work finishes out of order', async () => {
        const delays = [30, 5, 20, 1];
        const result = await mapLimit(delays, 4, async delay => {
            await new Promise(resolve => setTimeout(resolve, delay));
            return delay;
        });
        expect(result).toEqual(delays);
    });

    it('never runs more than the limit at once', async () => {
        let inFlight = 0;
        let peak = 0;
        const result = await mapLimit(Array.from({ length: 12 }, (_, index) => index), 3, async index => {
            inFlight += 1;
            peak = Math.max(peak, inFlight);
            await new Promise(resolve => setTimeout(resolve, 2));
            inFlight -= 1;
            return index * 2;
        });
        expect(peak).toBe(3);
        expect(result).toEqual(Array.from({ length: 12 }, (_, index) => index * 2));
    });

    it('isolates a failing item to null and keeps the rest', async () => {
        const result = await mapLimit([1, 2, 3, 4], 2, async value => {
            if (value === 2) throw new Error('this one failed');
            return value;
        });
        expect(result).toEqual([1, null, 3, 4]);
    });

    it('clamps the limit and handles an empty list', async () => {
        expect(await mapLimit([], 4, async value => value)).toEqual([]);
        let inFlight = 0;
        await mapLimit([1, 2, 3], 99, async () => {
            inFlight += 1;
            await new Promise(resolve => setTimeout(resolve, 1));
            inFlight -= 1;
        });
        expect(inFlight).toBe(0);
    });
});

describe('mapLimitResult', () => {
    it('reports each item as ok or the reason it failed', async () => {
        const result = await mapLimitResult([1, 2, 3], 2, async value => {
            if (value === 2) throw new CatalogFailure('no address');
            return value * 10;
        });
        expect(result[0]).toMatchObject({ ok: true, value: 10 });
        expect(result[1]).toMatchObject({ ok: false });
        expect((result[1] as { error: Error }).error.message).toBe('no address');
        expect(result[2]).toMatchObject({ ok: true, value: 30 });
    });

    it('returns an empty list for no work', async () => {
        expect(await mapLimitResult([], 2, async value => value)).toEqual([]);
    });
});

describe('firstSuccess', () => {
    it('returns the first successful result and skips failures', async () => {
        const winner = await firstSuccess([1, 2, 3, 4], 4, async value => {
            if (value <= 2) throw new Error('no');
            await new Promise(resolve => setTimeout(resolve, 5 - value));
            return value;
        });
        // 3 和 4 都成功，4 更快。
        expect(winner).toBe(4);
    });

    it('returns null when everything fails', async () => {
        expect(await firstSuccess([1, 2], 2, async () => { throw new Error('no'); })).toBeNull();
        expect(await firstSuccess([], 2, async value => value)).toBeNull();
    });
});

class CatalogFailure extends Error {}
