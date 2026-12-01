// dev/mobile-probe/node/run-web-probe.cjs
// 用本机的 Electron（和 Android WebView 同为 Chromium）把 web/ 下的探针页面跑一遍，验证不依赖原生层的部分：
// 沙箱页的 CSP + eval + DecompressionStream 是否通，音频页的 Web Audio 通路是否建得起来。
// 原生拦截这一项在桌面上没有等价物，只能到真机上测。
// 用法：env -u ELECTRON_RUN_AS_NODE npx electron dev/mobile-probe/node/run-web-probe.cjs

const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { app, BrowserWindow } = require('electron');

const WEB = path.join(__dirname, '../web');
const results = [];

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// 关掉窗口就退出应用会让第二次 loadURL 失败（Windows 上 window-all-closed 默认真退出）。
app.on('window-all-closed', () => {});

const openPage = async (name) => {
    const window = new BrowserWindow({ show: false });
    window.webContents.on('console-message', (event) => {
        const text = typeof event?.message === 'string' ? event.message : '';
        if (text && !text.includes('Security Warning')) console.log(`   [${name}] ${text.slice(0, 200)}`);
    });
    // loadFile 在这台机器上对另一个页面报 ERR_FAILED，loadURL + file:// 稳定；两边等价。
    await window.loadURL(pathToFileURL(path.join(WEB, name)).href);
    return window;
};

const runSandbox = async () => {
    const window = await openPage('sandbox-probe.html');
    await window.webContents.executeJavaScript('document.getElementById("run").click()');
    await wait(3000);
    const report = await window.webContents.executeJavaScript('window.__probeReport()');
    window.destroy();
    return report;
};

const runAudio = async () => {
    const window = await openPage('audio-probe.html');
    await window.webContents.executeJavaScript('document.getElementById("start").click()');
    await wait(2200);
    const report = await window.webContents.executeJavaScript('window.__probeReport()');
    window.destroy();
    return report;
};

app.whenReady().then(async () => {
    try {
        results.push({ page: 'sandbox', report: await runSandbox() });
    } catch (error) {
        results.push({ page: 'sandbox', error: String(error?.message ?? error) });
    }
    try {
        results.push({ page: 'audio', report: await runAudio() });
    } catch (error) {
        results.push({ page: 'audio', error: String(error?.message ?? error) });
    }

    for (const item of results) {
        console.log(`\n=== ${item.page} ===`);
        if (item.error) { console.log(`ERROR ${item.error}`); continue; }
        const report = item.report;
        if (report.results) {
            for (const row of report.results) console.log(`${row.ok ? 'PASS' : 'FAIL'}  ${row.name} — ${row.detail}`);
        } else {
            console.log(JSON.stringify(report, null, 2));
        }
    }
    app.exit(0);
});
