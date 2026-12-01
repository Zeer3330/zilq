// sources/lxmusic/main/asyncUtils.ts
// 洛雪模组里几处「批量做同一件事」的并发底座：探测、补音质、取流。
// 为什么自己写而不用 Promise.all：脚本跑在隐藏窗口里，底下还有出口的令牌桶和并发闸，
// 一下把几十个调用同时丢进去只会在闸上排队、把一个不回答的脚本拖成整批超时。这里给一个
// 保序、限量、单个失败不影响别人的并发 map，调用点自己决定失败怎么处理。

/**
 * 限量并发 map，输出跟输入同序。
 * - 同时最多 `limit` 个 worker 在途；limit 会被夹到 [1, items.length]。
 * - 每个 worker 的返回值按输入下标写回，不按完成先后。
 * - worker 抛错不会中断整批：该位置写 `null`，其它照跑；要区分失败用 `mapLimitResult`。
 */
export const mapLimit = async <T, R>(
    items: readonly T[],
    limit: number,
    worker: (item: T, index: number) => Promise<R>,
): Promise<Array<R | null>> => {
    const results = new Array<R | null>(items.length).fill(null);
    if (items.length === 0) return results;
    let cursor = 0;
    const lanes = Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, async () => {
        for (;;) {
            const index = cursor++;
            if (index >= items.length) return;
            try {
                results[index] = await worker(items[index], index);
            } catch {
                // 单个失败留 null：探测/补档/取流里一家不行就该试下一家，不该拖垮整批。
                results[index] = null;
            }
        }
    });
    await Promise.all(lanes);
    return results;
};

/**
 * `mapLimit` 的带原因版本：每个位置回 `ok` 或失败的 `error`，调用点需要把「没有结果」和「为什么没有」分开时用。
 */
export const mapLimitResult = async <T, R>(
    items: readonly T[],
    limit: number,
    worker: (item: T, index: number) => Promise<R>,
): Promise<Array<{ ok: true; value: R } | { ok: false; error: unknown }>> => {
    if (items.length === 0) return [];
    let cursor = 0;
    const results = new Array<{ ok: true; value: R } | { ok: false; error: unknown }>(items.length);
    const lanes = Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, async () => {
        for (;;) {
            const index = cursor++;
            if (index >= items.length) return;
            try {
                results[index] = { ok: true, value: await worker(items[index], index) };
            } catch (error) {
                results[index] = { ok: false, error };
            }
        }
    });
    await Promise.all(lanes);
    return results;
};

/**
 * 只返回最先成功的那个（竞速），其余在途结果丢弃。用于「哪家脚本先给可用地址就用哪家」，
 * 又不想串行一个个等：失败的不挡路，成功的立刻返回，窗口/出口的占用随调用结束自然释放。
 */
export const firstSuccess = async <T, R>(
    items: readonly T[],
    limit: number,
    worker: (item: T, index: number) => Promise<R>,
): Promise<R | null> => {
    if (items.length === 0) return null;
    let winner: R | null = null;
    let cursor = 0;
    let settled = false;
    const lanes = Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, async () => {
        while (!settled) {
            const index = cursor++;
            if (index >= items.length) return;
            try {
                const value = await worker(items[index], index);
                if (!settled) {
                    winner = value;
                    settled = true;
                    return;
                }
            } catch {
                // 换下一条。
            }
        }
    });
    await Promise.all(lanes);
    return winner;
};
