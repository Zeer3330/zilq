'use strict';

// test/manual/karaoke-latency-report/loopback-main.cjs
// 在隔离的 Electron 实例里量输出侧延迟：加载 probe.html，经系统环回（WASAPI loopback）采集真实输出。
// 不启动应用的任何窗口、不读应用 profile，跑完即退；用户正在用的实例不受影响。
// 用法：node loopback-main.cjs [--exclusive] [--runs=3]
//
// 环回音频走 Electron 的 setDisplayMediaRequestHandler({ audio: 'loopback' })：
// getUserMedia 的 chromeMediaSource:'desktop' 在新版本里不再给音频，只有这条通道能拿到整机输出。

const path = require('path');
const { app, BrowserWindow, desktopCapturer, session } = require('electron');

const args = process.argv.slice(2);
const exclusive = args.includes('--exclusive');
const runs = Number((args.find(arg => arg.startsWith('--runs=')) || '--runs=3').split('=')[1]) || 3;

// 独占档必须给 Chromium 的音频后端开关：和应用的 karaokeExclusiveAudio 设置同一个开关。
if (exclusive) app.commandLine.appendSwitch('enable-exclusive-audio');
// 隔离 profile：不和用户正在用的实例抢单例锁。
app.setPath('userData', path.join(app.getPath('temp'), 'folia-karaoke-latency-probe'));
app.disableHardwareAcceleration();

const fail = (message) => {
    console.error('PROBE_FAIL', message);
    process.exitCode = 1;
    app.quit();
};

setTimeout(() => fail('timeout'), 90000);

app.whenReady().then(async () => {
    session.defaultSession.setDisplayMediaRequestHandler(async (request, callback) => {
        const sources = await desktopCapturer.getSources({ types: ['screen'] });
        if (!sources.length) return callback({});
        callback({ video: sources[0], audio: 'loopback' });
    }, { useSystemPicker: false });

    const win = new BrowserWindow({
        show: false,
        width: 480,
        height: 320,
        webPreferences: {
            nodeIntegration: false,
            contextIsolation: true,
            backgroundThrottling: false,
            autoplayPolicy: 'no-user-gesture-required',
        },
    });
    win.webContents.on('console-message', (_event, _level, message) => console.error('[page]', message));
    await win.loadURL('http://localhost:3000/test/manual/karaoke-latency-report/probe.html');
    try {
        const result = await win.webContents.executeJavaScript(`window.runLoop(${runs})`, true);
        console.log(JSON.stringify({ exclusive, runs, result }, null, 2));
        app.quit();
    } catch (error) {
        fail(error && error.message || String(error));
    }
});
