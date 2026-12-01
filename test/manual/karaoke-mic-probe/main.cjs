// 隔离的音频采集探针宿主：用 Chromium fake 音频设备喂 voice.wav，避免占用真实麦克风与外放
const { app, BrowserWindow, session } = require('electron');
const path = require('path');

app.commandLine.appendSwitch('use-fake-device-for-media-stream');
app.commandLine.appendSwitch('use-fake-ui-for-media-stream');
app.commandLine.appendSwitch(
    'use-file-for-fake-audio-capture',
    path.join(__dirname, 'voice.wav').replace(/\\/g, '/'),
);
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');

app.whenReady().then(() => {
    session.defaultSession.setPermissionRequestHandler((_wc, _permission, callback) => callback(true));
    session.defaultSession.setPermissionCheckHandler(() => true);

    const win = new BrowserWindow({
        width: 960,
        height: 720,
        show: true,
        webPreferences: { nodeIntegration: false, contextIsolation: true, backgroundThrottling: false },
    });
    win.loadFile(path.join(__dirname, 'probe.html'));
});
