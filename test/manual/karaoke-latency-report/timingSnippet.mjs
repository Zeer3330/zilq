// test/manual/karaoke-latency-report/timingSnippet.mjs
// 共用的采样片段：建一个当前的 AudioContext，等设备真正开始跑（outputLatency 在刚 resume 时还是 0，
// 必须等几百毫秒才报出真实值），然后连续采 baseLatency / outputLatency / getOutputTimestamp 映射。
// 返回每个 hint 档的样本与中位数。片段由 CDP 或隔离 Electron 注入执行。

export const TIMING_SNIPPET = `(async () => {
    const out = { contexts: [] };
    for (const hint of ['interactive', 'playback']) {
        const ctx = new AudioContext({ latencyHint: hint });
        await ctx.resume();
        const silent = ctx.createConstantSource();
        silent.offset.value = 0;
        silent.connect(ctx.destination);
        silent.start();
        // 设备起来需要时间：首读的 outputLatency 常见是 0，等 600 ms 再开始采。
        await new Promise(r => setTimeout(r, 600));
        const rows = [];
        for (let i = 0; i < 24; i += 1) {
            const ts = ctx.getOutputTimestamp ? ctx.getOutputTimestamp() : null;
            const latencyFromTs = ts && Number.isFinite(ts.contextTime) && Number.isFinite(ts.performanceTime) && ts.contextTime > 0
                ? ts.performanceTime - ts.contextTime * 1000
                : null;
            rows.push({
                baseLatency: ctx.baseLatency,
                outputLatency: ctx.outputLatency ?? null,
                latencyFromTimestamp: latencyFromTs,
                ctxTime: ts ? ts.contextTime : null,
                now: performance.now(),
            });
            await new Promise(r => setTimeout(r, 80));
        }
        const stat = (values) => {
            const list = values.filter(v => typeof v === 'number' && Number.isFinite(v)).sort((a, b) => a - b);
            if (!list.length) return null;
            return { median: list[list.length >> 1], min: list[0], max: list[list.length - 1], n: list.length };
        };
        out.contexts.push({
            hint,
            sampleRate: ctx.sampleRate,
            baseLatency: stat(rows.map(r => r.baseLatency)),
            outputLatency: stat(rows.map(r => r.outputLatency)),
            latencyFromTimestamp: stat(rows.map(r => r.latencyFromTimestamp)),
            sinkId: typeof ctx.sinkId === 'string' ? ctx.sinkId : null,
        });
        silent.stop();
        silent.disconnect();
        await ctx.close();
    }
    return out;
})()`;
