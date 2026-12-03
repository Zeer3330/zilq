// dev/mobile-probe/node/probe-play.cjs
// 验证手机宿主上的播放链路：omni 取地址 → WebView 里真的出声。
// 前提：另开两个终端跑 `npm run mobile:host` 与 `npx vite --mode mobile --port 4174`。
// 用法：node dev/mobile-probe/node/probe-play.cjs [音源 id] [关键词]
//   默认 netease 周杰伦；酷狗与 QQ 需要登录态，未登录时它们会明确回"没有地址"。
const { app, BrowserWindow } = require('electron');

const providerId = process.argv[2] ?? 'netease';
const keyword = process.argv[3] ?? '周杰伦';

// 页面里 play() 没有用户手势：开发环境放开自动播放策略，否则测不出"能不能出声"。
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
app.on('window-all-closed', () => {});

app.whenReady().then(async () => {
    const window = new BrowserWindow({ show: false, width: 412, height: 915 });
    await window.loadURL('http://127.0.0.1:4174/?host=1');
    // 宿主起来、音源 client 注册完成大约要十几秒（和首屏一致）。
    await new Promise((resolve) => setTimeout(resolve, 18000));

    const report = await window.webContents.executeJavaScript(`(async () => {
        const { omni } = await import('/src/services/onlineMusic/omni.ts');
        const entry = { provider: ${JSON.stringify(providerId)}, keyword: ${JSON.stringify(keyword)} };
        try {
            const page = await omni.searchProviderSongs(entry.provider, entry.keyword, { limit: 3, offset: 0 });
            const song = (page.items || [])[0];
            if (!song) return { ...entry, error: '搜索没有结果' };
            entry.song = song.name;
            const source = await omni.getAudioSource(song, 'standard');
            if (!source?.url) return { ...entry, error: '没有地址' };
            entry.urlHost = new URL(source.url).host;
            const audio = new Audio(source.url);
            entry.play = await audio.play().then(() => true).catch((error) => 'ERR:' + error.message);
            await new Promise((resolve) => setTimeout(resolve, 2500));
            entry.currentTime = Number(audio.currentTime.toFixed(2));
            entry.readyState = audio.readyState;
            entry.mediaError = audio.error ? audio.error.code : null;
            audio.pause();
            audio.src = '';
            entry.verdict = entry.currentTime > 1 ? 'audible' : 'silent';
        } catch (error) {
            entry.error = String(error?.message ?? error).slice(0, 160);
        }
        return entry;
    })()`);

    console.log(JSON.stringify(report, null, 1));
    app.exit(report.verdict === 'audible' ? 0 : 1);
});
