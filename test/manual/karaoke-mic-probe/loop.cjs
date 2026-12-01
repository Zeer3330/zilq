// 对照：耳返信号回采到扬声器时，AEC 会不会把人声一起消掉
const { _electron: electron } = require('playwright');
const path = require('path');

const AEC = { echoCancellation: true, noiseSuppression: false, autoGainControl: false };
const RAW = { echoCancellation: false, noiseSuppression: false, autoGainControl: false };

(async () => {
    const env = { ...process.env };
    delete env.ELECTRON_RUN_AS_NODE;
    const app = await electron.launch({ args: [path.join(__dirname, 'main.cjs')], cwd: path.resolve(__dirname, '../..'), env });
    const page = await app.firstWindow();
    await page.waitForFunction(() => window.ready === true, null, { timeout: 15000 });

    const runs = [
        { id: 'aec-noloop', constraints: AEC, gain: 0 },
        { id: 'aec-loop', constraints: AEC, gain: 0.35 },
        { id: 'raw-noloop', constraints: RAW, gain: 0 },
        { id: 'raw-loop', constraints: RAW, gain: 0.35 },
    ];

    const out = {};
    for (const r of runs) {
        const res = await page.evaluate(
            ([c, g]) => window.captureWithMonitor(c, 4, g),
            [r.constraints, r.gain],
        );
        out[r.id] = {
            gain: r.gain,
            settings: {
                aec: res.settings.echoCancellation,
                ns: res.settings.noiseSuppression,
                agc: res.settings.autoGainControl,
                latency: res.settings.latency,
            },
            summary: await page.evaluate((x) => window.summarize(x), res),
            frames: res.frames,
        };
        await page.waitForTimeout(400);
    }

    // 与前一项比，看耳返回采本身造成多少压制（同约束、有/无 loop）
    const cmp = async (a, b) => page.evaluate(([x, y]) => window.compareTo(x, y), [out[a], out[b]]);
    out.delta = {
        'aec: loop vs noloop': await cmp('aec-noloop', 'aec-loop'),
        'raw: loop vs noloop': await cmp('raw-noloop', 'raw-loop'),
    };
    for (const k of Object.keys(out)) {
        if (!out[k].summary) continue;
        console.log(
            k.padEnd(12),
            'mean', out[k].summary.meanDb.toFixed(1),
            'p05', out[k].summary.p05Db.toFixed(1),
            'p95', out[k].summary.p95Db.toFixed(1),
            'sil', out[k].summary.silenceRatio.toFixed(2),
        );
    }
    console.log('delta aec  :', JSON.stringify(out.delta['aec: loop vs noloop']));
    console.log('delta raw  :', JSON.stringify(out.delta['raw: loop vs noloop']));

    require('fs').writeFileSync(path.join(__dirname, 'loop.json'), JSON.stringify(out, null, 2));
    await app.close();
})().catch((e) => { console.error(e); process.exit(1); });
