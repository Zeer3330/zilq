// dev/mobile-probe/node/preview.cjs
// 在电脑上预览手机界面：一个手机尺寸的 Electron 窗口，加载 `--mode mobile` 的页面，并自动起宿主与开发服务器。
// 这不是真 WebView：CookieManager、前台服务、Android 权限这些手机专属行为它测不出来，界面与交互够用。
// 用法：
//   npm run mobile:preview                      开窗口，改代码热更新
//   npm run mobile:preview -- --shot out.png    截一张图就退出（不开窗口），用来对比改动
//   npm run mobile:preview -- --width 360 --height 800 --scale 3 --no-host
const { app, BrowserWindow } = require('electron');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const args = process.argv.slice(2);
const flagOf = (name, fallback) => {
    const at = args.indexOf(name);
    return at >= 0 ? args[at + 1] : fallback;
};
const WIDTH = Number(flagOf('--width', 412));
const HEIGHT = Number(flagOf('--height', 915));
const SCALE = Number(flagOf('--scale', 2.625));
const SHOT = flagOf('--shot', null);
const SHOT_DELAY_MS = Number(flagOf('--wait', 20000));
const WITH_HOST = !args.includes('--no-host');
const HOST_PORT = Number(flagOf('--host-port', 8790));
const CDP_PORT = Number(flagOf('--cdp-port', 9224));
const CONTROL_PORT = Number(flagOf('--control-port', 9225));
const VITE_PORT = Number(flagOf('--port', 4174));

const REPO = path.resolve(__dirname, '../../..');

// 开调试端口要在 ready 之前：这样 AI/DevTools 能直接连上来驱动这个预览窗口。
app.commandLine.appendSwitch('remote-debugging-port', String(CDP_PORT));
const children = [];

// Electron 在 Windows 上是 GUI 子系统：console.log 到重定向的文件里要靠缓冲，看不到就以为卡住了。
// 关键步骤另写一份到文件，排查用。
const stepLog = path.join(REPO, '.zilq-mobile-data', 'preview-steps.log');
const note = (text) => {
    try {
        fs.appendFileSync(stepLog, `${new Date().toISOString().slice(11, 19)} ${text}\n`);
    } catch {
        // 日志写不了不影响预览
    }
};

const start = (label, command, commandArgs, cwd, extraEnv = {}) => {
    const child = spawn(command, commandArgs, { cwd, env: { ...process.env, ...extraEnv }, shell: process.platform === 'win32' });
    children.push(child);
    const log = fs.createWriteStream(path.join(REPO, '.zilq-mobile-data', `preview-${label}.log`), { flags: 'a' });
    child.stdout?.pipe(log);
    child.stderr?.pipe(log);
    child.on('exit', (code) => console.log(`[preview] ${label} 退出（${code}）`));
    return child;
};

const waitFor = async (url, timeoutMs, label) => {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
        try {
            const response = await fetch(url);
            if (response.ok) return true;
        } catch {
            // 还没起来
        }
        await new Promise((resolve) => setTimeout(resolve, 500));
    }
    console.warn(`[preview] ${label} 没在 ${timeoutMs}ms 内就绪：${url}`);
    return false;
};

const stopChildren = () => {
    for (const child of children.splice(0)) {
        if (child.killed) continue;
        // Windows 上 shell 起的进程要整棵树结束，否则 vite 会留在后台。
        if (process.platform === 'win32' && child.pid) {
            spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
        } else {
            child.kill();
        }
    }
};

/**
 * 预览窗口的控制接口（只监听 127.0.0.1）：
 *   POST /eval   {"expression": "..."}   → { ok, value }
 *   POST /click  {"x": 100, "y": 200}    → 真实鼠标点击
 *   POST /reload
 *   GET  /shot                           → PNG
 *   GET  /info                           → 尺寸、UA、当前 URL
 */
const startControl = (window) => {
    const http = require('node:http');
    const server = http.createServer((request, response) => {
        const url = new URL(request.url, 'http://127.0.0.1');
        const json = (status, payload) => {
            response.writeHead(status, { 'content-type': 'application/json; charset=utf-8' });
            response.end(JSON.stringify(payload));
        };
        if (url.pathname === '/info') {
            return json(200, {
                ok: true,
                url: window.webContents.getURL(),
                size: [WIDTH, HEIGHT],
                scale: SCALE,
                userAgent: window.webContents.getUserAgent(),
            });
        }
        if (url.pathname === '/shot') {
            return window.webContents.capturePage().then((image) => {
                const png = image.toPNG();
                response.writeHead(200, { 'content-type': 'image/png', 'content-length': png.length });
                response.end(png);
            });
        }
        if (url.pathname === '/reload') {
            window.webContents.reload();
            return json(200, { ok: true });
        }
        if (request.method !== 'POST') return json(404, { ok: false, error: 'not found' });

        let raw = '';
        request.on('data', (chunk) => { raw += chunk; });
        request.on('end', async () => {
            let body = {};
            try { body = raw ? JSON.parse(raw) : {}; } catch { return json(400, { ok: false, error: 'bad json' }); }
            try {
                if (url.pathname === '/eval') {
                    const value = await window.webContents.executeJavaScript(String(body.expression ?? 'null'), true);
                    return json(200, { ok: true, value });
                }
                if (url.pathname === '/click') {
                    const x = Math.round(Number(body.x));
                    const y = Math.round(Number(body.y));
                    window.webContents.sendInputEvent({ type: 'mouseDown', x, y, button: 'left', clickCount: 1 });
                    window.webContents.sendInputEvent({ type: 'mouseUp', x, y, button: 'left', clickCount: 1 });
                    return json(200, { ok: true, clicked: [x, y] });
                }
                return json(404, { ok: false, error: 'not found' });
            } catch (error) {
                return json(500, { ok: false, error: String(error?.message ?? error) });
            }
        });
    });
    server.listen(CONTROL_PORT, '127.0.0.1', () => {
        console.log(`[preview] 控制接口 http://127.0.0.1:${CONTROL_PORT}：/eval /click /shot /info /reload`);
    });
    app.on('will-quit', () => server.close());
};

process.on('uncaughtException', (error) => {
    note(`uncaught ${error?.stack ?? error}`);
});
process.on('unhandledRejection', (error) => {
    note(`rejection ${error?.stack ?? error}`);
});

app.on('window-all-closed', () => {
    stopChildren();
    app.quit();
});
process.on('exit', stopChildren);

app.whenReady().then(async () => {
    note('whenReady');
    fs.mkdirSync(path.join(REPO, '.zilq-mobile-data'), { recursive: true });

    const base = `http://127.0.0.1:${VITE_PORT}/`;

    const window = new BrowserWindow({
        width: WIDTH,
        height: HEIGHT,
        useContentSize: true,
        show: !SHOT,
        title: `手机预览 ${WIDTH}×${HEIGHT}`,
        backgroundColor: '#111318',
        autoHideMenuBar: true,
        webPreferences: { contextIsolation: true, nodeIntegration: false },
    });

    // 手机 UA：渲染层和壳里的 AppActivity 用同一套标记前后缀，界面才会走移动布局。
    window.webContents.setUserAgent(
        'Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36 ZilqMobile',
    );
    note('window-created');
    // 设备模拟（像素比/触摸）要经 webContents.debugger：这台机器上一 attach 就卡住主线程，
    // 连超时都跑不到，所以不做了。尺寸靠窗口，UA 靠下面这行，够看界面。
    note('emulation-skipped');
    // 先把窗口显示出来（带一句提示），别让人对着"什么都没发生"等一分钟。
    await window.loadURL(
        `data:text/html;charset=utf-8,${encodeURIComponent(
            `<body style="margin:0;background:#111318;color:#d4d4d8;font:14px/1.6 system-ui;display:flex;align-items:center;justify-content:center;height:100vh">
               <div>正在启动开发服务器与宿主…<br><span style="font-size:12px;color:#71717a">首次启动要编译依赖，约 20–60 秒</span></div>
             </body>`,
        )}`,
    );
    note('window-shown');
    note('splash-loaded');
    console.log('[preview] 窗口已打开，正在启动服务');

    // 控制接口：AI/脚本用 HTTP 直接读页面、求值、点击、截图（CDP 端口在本机连不上）。
    startControl(window);
    note('control-started');

    if (WITH_HOST) {
        // process.execPath 在 Electron 里是 electron.exe：带 ELECTRON_RUN_AS_NODE 才是纯 Node。
        start('host', process.execPath, [path.join(REPO, 'mobile/node/host.mjs'), '--port', String(HOST_PORT)], REPO, { ELECTRON_RUN_AS_NODE: '1' });
    }
    start('vite', 'npx', ['vite', '--mode', 'mobile', '--port', String(VITE_PORT), '--strictPort'], REPO);

    const ready = await waitFor(base, 120000, '开发服务器');
    if (WITH_HOST) await waitFor(`http://127.0.0.1:${HOST_PORT}/health`, 30000, '宿主');
    if (!ready) {
        console.log('[preview] 开发服务器没起来，窗口留着显示提示');
        return;
    }

    await window.loadURL(`${base}?host=1`);
    note(`loaded ${base}`);
    console.log(`[preview] 已打开 ${base}?host=1 （${WIDTH}×${HEIGHT} @${SCALE}x）`);

    if (SHOT) {
        await new Promise((resolve) => setTimeout(resolve, SHOT_DELAY_MS));
        const image = await window.webContents.capturePage();
        fs.writeFileSync(path.resolve(SHOT), image.toPNG());
        console.log(`[preview] 截图：${path.resolve(SHOT)}`);
        stopChildren();
        app.exit(0);
    }
});
