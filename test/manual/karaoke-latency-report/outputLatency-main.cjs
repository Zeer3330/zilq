'use strict';

// test/manual/karaoke-latency-report/outputLatency-main.cjs
// 隔离 Electron 实例里量「正在出声时」的 AudioContext.outputLatency：共享档 / WASAPI 独占档各跑一次。
// 不采系统环回（那一路在本机起不来），只读浏览器实际报告的输出缓冲，避免把无声时的 0 当成真值。
// 用法：env -u ELECTRON_RUN_AS_NODE ./node_modules/.bin/electron test/manual/karaoke-latency-report/outputLatency-main.cjs [--exclusive]

const path = require('path');
const { app, BrowserWindow } = require('electron');

const exclusive = process.argv.includes('--exclusive');
if (exclusive) app.commandLine.appendSwitch('enable-exclusive-audio');
app.setPath('userData', path.join(app.getPath('temp'), 'folia-karaoke-output-latency-probe'));
app.disableHardwareAcceleration();

app.whenReady().then(async () => {
    const win = new BrowserWindow({
        show: false,
        width: 320,
        height: 200,
        webPreferences: { nodeIntegration: false, contextIsolation: true, backgroundThrottling: false },
    });
    await win.loadURL('http://localhost:3000/test/manual/karaoke-latency-report/outputLatency.html');
    try {
        const result = await win.webContents.executeJavaScript('window.runOutputLatency()', true);
        console.log(JSON.stringify({ exclusive, result }, null, 2));
    } catch (error) {
        console.error('PROBE_FAIL', error && error.message || error);
        process.exitCode = 1;
    } finally {
        win.destroy();
        app.quit();
    }
});
