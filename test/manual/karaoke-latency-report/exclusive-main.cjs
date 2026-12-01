// test/manual/karaoke-latency-report/exclusive-main.cjs
// 隔离 Electron 实例里测音频时序：可带 --enable-exclusive-audio 与应用设置同一个开关，
// 对比共享档与独占档的 baseLatency / outputLatency。不加载应用页面、不碰应用 profile。
// 用法：node exclusive-main.cjs [--exclusive]
// 独占档会独占输出设备：先确认没有别的程序正在用这只设备，否则打开会失败（失败本身也是结论）。

const path = require('path');
const { pathToFileURL } = require('url');
const { app, BrowserWindow } = require('electron');

const exclusive = process.argv.slice(2).includes('--exclusive');
if (exclusive) app.commandLine.appendSwitch('enable-exclusive-audio');
app.setPath('userData', path.join(app.getPath('temp'), 'folia-karaoke-timing-probe'));
app.disableHardwareAcceleration();

const done = (payload, failed = false) => {
    console.log(JSON.stringify({ exclusive, ...payload }, null, 2));
    if (failed) process.exitCode = 1;
    app.quit();
};

setTimeout(() => done({ error: 'timeout' }, true), 60000);

app.whenReady().then(async () => {
    const win = new BrowserWindow({ show: false, webPreferences: { nodeIntegration: false, contextIsolation: true, backgroundThrottling: false } });
    await win.loadURL('data:text/html,<html><body>timing</body></html>');
    try {
        // 片段是源码字符串，由主进程读出来注入；页面里没有 import 依赖。
        const { TIMING_SNIPPET } = await import(pathToFileURL(path.join(__dirname, 'timingSnippet.mjs')).href);
        const result = await win.webContents.executeJavaScript(TIMING_SNIPPET, true);
        done({ result });
    } catch (error) {
        done({ error: error && error.message || String(error) }, true);
    }
});
