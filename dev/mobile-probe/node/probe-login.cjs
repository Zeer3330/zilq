// dev/mobile-probe/node/probe-login.cjs
// 在手机宿主上跑扫码登录：出二维码、存 PNG、轮询到确认或超时。
// 前提：另开两个终端跑 `npm run mobile:host` 与 `npx vite --mode mobile --port 4174`。
// 用法：node dev/mobile-probe/node/probe-login.cjs [音源,逗号分隔] [轮询秒数]
//   node dev/mobile-probe/node/probe-login.cjs netease,kugou,qq 240
const fs = require('node:fs');
const path = require('node:path');
const { app, BrowserWindow } = require('electron');

const PROVIDERS = (process.argv[2] ?? 'netease').split(',').map((id) => id.trim()).filter(Boolean);
const WAIT_SECONDS = Number(process.argv[3] ?? 240);
const OUT_DIR = path.join(__dirname, 'out');

app.on('window-all-closed', () => {});

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

app.whenReady().then(async () => {
    const window = new BrowserWindow({ show: false, width: 412, height: 915 });
    await window.loadURL('http://127.0.0.1:4174/?host=1');
    // 等音源 client 注册完成：慢的时候要二三十秒，硬等固定时间会时好时坏。
    const deadlineWait = Date.now() + 90000;
    let registered = 0;
    while (Date.now() < deadlineWait) {
        registered = await window.webContents.executeJavaScript(`
            (async () => {
                const registry = await import('/src/services/onlineMusic/providerRegistry.ts');
                return registry.listOnlineMusicProviders().length;
            })()
        `).catch(() => 0);
        if (registered >= PROVIDERS.length) break;
        await sleep(2000);
    }
    console.log(`[login] 已注册音源 ${registered} 个`);

    fs.mkdirSync(OUT_DIR, { recursive: true });
    const sessions = [];

    /** 出一张新二维码并覆盖 PNG：二维码有效期只有几分钟，用户不在就得换一张。 */
    const startOne = async (provider) => {
        const started = await window.webContents.executeJavaScript(`
            (async () => {
                const { omni } = await import('/src/services/onlineMusic/omni.ts');
                const result = await omni.startLogin(${JSON.stringify(provider)});
                return { key: result.key, imageUrl: result.imageUrl };
            })()
        `).catch((error) => ({ error: String(error.message) }));
        if (!started?.key) {
            console.log(`[login] ${provider} 起不来：${started?.error ?? '没有 key'}`);
            return null;
        }
        const base64 = String(started.imageUrl ?? '').replace(/^data:image\/png;base64,/, '');
        const png = path.join(OUT_DIR, `qr-${provider}.png`);
        if (base64) fs.writeFileSync(png, Buffer.from(base64, 'base64'));
        console.log(`[login] ${provider} 二维码已出：${base64 ? png : '（没有图片）'}`);
        return { provider, key: started.key, png: base64 ? png : null, state: 'started' };
    };

    for (const provider of PROVIDERS) {
        const session = await startOne(provider);
        if (session) sessions.push(session);
    }

    if (sessions.length === 0) {
        app.exit(1);
        return;
    }

    const deadline = Date.now() + WAIT_SECONDS * 1000;
    while (Date.now() < deadline && sessions.some((session) => session.state !== 'confirmed')) {
        await sleep(3000);
        for (const session of sessions) {
            if (session.state === 'confirmed') continue;
            const state = await window.webContents.executeJavaScript(`
                (async () => {
                    const { omni } = await import('/src/services/onlineMusic/omni.ts');
                    return await omni.checkLogin(${JSON.stringify(session.provider)}, ${JSON.stringify(session.key)})
                        .catch((error) => ({ state: 'error', message: String(error.message) }));
                })()
            `);
            const name = state?.state ?? 'unknown';
            if (name !== session.state) {
                session.state = name;
                console.log(`[login] ${new Date().toISOString().slice(11, 19)} ${session.provider} → ${name}`);
            }
            if (name === 'expired') {
                // 过期就换一张，别让人对着一张失效的图扫。
                const fresh = await startOne(session.provider);
                if (fresh) {
                    session.key = fresh.key;
                    session.state = 'started';
                    console.log(`[login] ${new Date().toISOString().slice(11, 19)} ${session.provider} 已换新二维码`);
                }
            }
            if (name === 'confirmed') break;
        }
    }

    const accounts = await window.webContents.executeJavaScript(`
        (async () => {
            const { useOnlineProviderAccountStore } = await import('/src/stores/useOnlineProviderAccountStore.ts');
            const accounts = useOnlineProviderAccountStore.getState().accounts;
            const out = {};
            for (const id of ${JSON.stringify(PROVIDERS)}) {
                const account = accounts[id];
                out[id] = {
                    signedIn: Boolean(account?.userId || account?.nickname),
                    nickname: account?.nickname ?? null,
                    userIdPrefix: account?.userId ? String(account.userId).slice(0, 3) + '***' : null,
                };
            }
            return out;
        })()
    `);

    console.log(JSON.stringify({ sessions: sessions.map(({ key, ...rest }) => rest), accounts }, null, 1));
    app.exit(sessions.every((session) => session.state === 'confirmed') ? 0 : 2);
});
