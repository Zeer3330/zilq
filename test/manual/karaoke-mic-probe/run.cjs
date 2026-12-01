// 跑采集约束矩阵，量化回声消除对近端人声的压制程度
const { _electron: electron } = require('playwright');
const fs = require('fs');
const path = require('path');

const CASES = [
    { id: 'off', constraints: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } },
    { id: 'aec', constraints: { echoCancellation: true, noiseSuppression: false, autoGainControl: false } }, // 生产约束
    { id: 'ns', constraints: { echoCancellation: false, noiseSuppression: true, autoGainControl: false } },
    { id: 'agc', constraints: { echoCancellation: false, noiseSuppression: false, autoGainControl: true } },
    { id: 'default', constraints: true },
];

(async () => {
    const env = { ...process.env };
    delete env.ELECTRON_RUN_AS_NODE;

    const app = await electron.launch({ args: [path.join(__dirname, 'main.cjs')], cwd: path.resolve(__dirname, '../..'), env });
    const page = await app.firstWindow();
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    await page.waitForFunction(() => window.ready === true, null, { timeout: 15000 });

    const results = {};
    for (const c of CASES) {
        const run = await page.evaluate(
            ([constraints, seconds]) => window.capture(constraints, seconds),
            [c.constraints, 4],
        );
        results[c.id] = {
            requested: c.constraints,
            settings: run.settings,
            caps: run.caps,
            frameMs: Number(run.frameMs.toFixed(1)),
            summary: await page.evaluate((r) => window.summarize(r), run),
            frames: run.frames,
        };
        await page.waitForTimeout(250);
    }

    const base = results.off;
    const report = {
        generatedAt: new Date().toISOString(),
        platform: process.platform,
        cases: {},
    };
    for (const [id, r] of Object.entries(results)) {
        report.cases[id] = {
            requested: r.requested,
            effective: {
                echoCancellation: r.settings.echoCancellation,
                noiseSuppression: r.settings.noiseSuppression,
                autoGainControl: r.settings.autoGainControl,
                sampleRate: r.settings.sampleRate,
                latency: r.settings.latency,
                channelCount: r.settings.channelCount,
            },
            caps: {
                echoCancellation: r.caps.echoCancellation,
                noiseSuppression: r.caps.noiseSuppression,
                autoGainControl: r.caps.autoGainControl,
            },
            summary: r.summary,
            vsOff: id === 'off' ? null : await page.evaluate(([b, x]) => window.compareTo(b, x), [base, r]),
        };
    }

    // 录制中切换约束是否打断 MediaRecorder
    report.swapDuringRecording = await page.evaluate(async () => {
        const stream = await navigator.mediaDevices.getUserMedia({
            audio: { echoCancellation: true, noiseSuppression: false, autoGainControl: false },
        });
        const track = stream.getAudioTracks()[0];
        const rec = new MediaRecorder(stream);
        const chunks = [];
        let stoppedDuringSwap = false;
        rec.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data.size); };
        rec.start(400);
        await new Promise((r) => setTimeout(r, 1600));
        const before = { state: rec.state, chunks: chunks.length, settings: track.getSettings().echoCancellation };
        let applyError = null;
        try {
            await track.applyConstraints({ echoCancellation: false });
        } catch (e) {
            applyError = String(e);
        }
        await new Promise((r) => setTimeout(r, 1600));
        const after = { state: rec.state, chunks: chunks.length, settings: track.getSettings().echoCancellation };
        if (rec.state !== 'inactive') rec.stop();
        await new Promise((r) => setTimeout(r, 300));
        stoppedDuringSwap = after.state === 'inactive' && before.state === 'recording';
        stream.getTracks().forEach((t) => t.stop());
        return { before, after, applyError, stoppedDuringSwap };
    });

    report.errors = errors;
    const out = path.join(__dirname, 'report.json');
    fs.writeFileSync(out, JSON.stringify(report, null, 2));

    for (const [id, r] of Object.entries(report.cases)) {
        console.log(
            id.padEnd(8),
            'eff(aec/ns/agc)=',
            [r.effective.echoCancellation, r.effective.noiseSuppression, r.effective.autoGainControl].join('/'),
            '| meanDb',
            r.summary.meanDb.toFixed(1),
            '| p05',
            r.summary.p05Db.toFixed(1),
            '| p95',
            r.summary.p95Db.toFixed(1),
            '| sil',
            r.summary.silenceRatio.toFixed(2),
            r.vsOff ? `| dMed ${r.vsOff.medianDeltaDb} eaten ${r.vsOff.eatenRatio} boost ${r.vsOff.boostedRatio} shift ${r.vsOff.shiftMs}ms` : '',
        );
    }
    console.log('swap:', JSON.stringify(report.swapDuringRecording));
    if (errors.length) console.log('errors:', errors);
    await app.close();
})().catch((e) => { console.error(e); process.exit(1); });
