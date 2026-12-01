// 录制中改约束会不会生效、会不会打断 MediaRecorder
const { _electron: electron } = require('playwright');
const path = require('path');

(async () => {
    const env = { ...process.env };
    delete env.ELECTRON_RUN_AS_NODE;
    const app = await electron.launch({ args: [path.join(__dirname, 'main.cjs')], cwd: path.resolve(__dirname, '../..'), env });
    const page = await app.firstWindow();
    await page.waitForFunction(() => window.ready === true, null, { timeout: 15000 });

    const out = await page.evaluate(async () => {
        const results = [];
        const trials = [
            { id: 'aec-on-to-off', initial: { echoCancellation: true, noiseSuppression: false, autoGainControl: false }, next: { echoCancellation: false } },
            { id: 'aec-off-to-on', initial: { echoCancellation: false, noiseSuppression: false, autoGainControl: false }, next: { echoCancellation: true } },
            { id: 'ns-off-to-on', initial: { echoCancellation: true, noiseSuppression: false, autoGainControl: false }, next: { noiseSuppression: true } },
            { id: 'agc-off-to-on', initial: { echoCancellation: true, noiseSuppression: false, autoGainControl: false }, next: { autoGainControl: true } },
        ];
        for (const t of trials) {
            const stream = await navigator.mediaDevices.getUserMedia({ audio: t.initial });
            const track = stream.getAudioTracks()[0];
            const rec = new MediaRecorder(stream);
            let chunks = 0;
            rec.ondataavailable = (e) => { if (e.data.size) chunks += 1; };
            rec.start(400);
            await new Promise((r) => setTimeout(r, 1400));
            const read = () => {
                const s = track.getSettings();
                return { aec: s.echoCancellation, ns: s.noiseSuppression, agc: s.autoGainControl, state: rec.state, chunks };
            };
            const before = read();
            let err = null;
            try { await track.applyConstraints(t.next); } catch (e) { err = String(e); }
            await new Promise((r) => setTimeout(r, 1400));
            const after = read();
            if (rec.state !== 'inactive') rec.stop();
            await new Promise((r) => setTimeout(r, 200));
            track.stop();
            results.push({ id: t.id, requested: t.next, before, after, err, changed: JSON.stringify(before) !== JSON.stringify(after) });
        }
        return results;
    });

    console.log(JSON.stringify(out, null, 2));
    await app.close();
})().catch((e) => { console.error(e); process.exit(1); });
