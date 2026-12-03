# mobile/ — Android 壳

渲染层用的是仓库根目录的 `src/`（同一份代码，不复制）；这个目录只放 Android 侧：
WebView 宿主、本机静态服务、前台服务，后面还有洛雪沙箱与 node 运行时。

方案与阶段见 `docs/mobile-dev-plan.md`，为什么这么做见 `docs/mobile-porting-fork.md`。

## 目录

```
mobile/
├── app/src/main/java/top/izuna/zilq/
│   ├── MainActivity.kt        开发者入口：打开应用，或单独跑探针
│   ├── AppActivity.kt         正式界面：WebView 加载本机服务
│   ├── LocalAssetServer.kt    把 assets/www 用 127.0.0.1 的 HTTP 发出去
│   ├── ProbeWebViewActivity.kt 两个真机实验（后台播放、洛雪沙箱）
│   └── PlaybackService.kt     前台服务（mediaPlayback），实验二用
├── app/src/main/assets/www/   构建产物，由 Gradle 从 dist-mobile/ 同步（不进仓库）
└── build.gradle.kts           含 syncWebAssets 任务
```

## 构建

```bash
npm run build:mobile      # 产物到 dist-mobile/（约 3 分钟，nebbia 笔画生成占大部分）
cd mobile
./gradlew assembleDebug   # 打包时把 dist-mobile 同步进 assets/www
adb install -r app/build/outputs/apk/debug/app-debug.apk
```

环境见 `npm run probe:android`；本机工具链在 `F:\Program\tools\android\`（JDK 17 / SDK 34 / Gradle 8.9）。

## 为什么用本机 HTTP 而不是 file://

构建产物是原生 ESM。`file://` 下 module 被当作跨源、直接被拒绝执行，`file:///android_asset/...` 也一样。
所以壳里起了一个只监听 `127.0.0.1`、只读 `assets/www`、只允许 GET/HEAD 的小服务（`LocalAssetServer`），
WebView 打开 `http://127.0.0.1:<port>/`。

这同时给后面的 node 服务留了位置：node 起来以后可以把同一端口让给它，或让它另开端口、由壳来决定 `window.electron` 的垫片指向谁。

## 宿主接口（RPC）

渲染层原本通过 preload 直接调主进程。手机上这条通道不存在，换成：

```
渲染层 window.electron  ←(Proxy 按路径造调用)→  HTTP POST /rpc  →  mobile/node/host.mjs
```

- 垫片：`src/mobile/hostBridge.ts`。只在 `--mode mobile` 构建里安装；宿主不可达就不装，渲染层继续走 Web 降级路径。
- 宿主：`mobile/node/host.mjs`。按 `shared/hostApi.json` 的方法路径分派，**方法名写错会在启动时直接抛**，不会悄悄返回 unsupported。
- 桌面调试：

```bash
npm run mobile:host          # 监听 127.0.0.1:8790，数据放 .zilq-mobile-data/
npx vite --mode mobile --port 4174
# 浏览器打开 http://127.0.0.1:4174/?host=1
```

`npm run mobile:host:list` 打印 `58/282` 的覆盖明细（哪些实现了、哪些还返回 unsupported）。

## 音源（M2）

三家内置音源的主入口在宿主里跑：`dist-mods/<id>/index.cjs` 用一份最小的 `FoliumSourceMainApi` 激活
（`mobile/node/sources.mjs`），client 模块由宿主用 `http://127.0.0.1:<port>/mods/<id>/client.mjs` 发出去。
桌面上这条链走的是 `folia-mod://` 协议，手机端换成同机的 HTTP，别的没变。

- 网易云、QQ 各自在本机起 API 服务（端口由音频源自己挑），渲染层直接 `fetch('http://127.0.0.1:<port>/...')`；
- 酷狗走 `request` / `anonymousSearch` 这类 rpc，签名在主入口里做；
- 实测：`omni.searchSongs('周杰伦', { limit: 3, offset: 0 })` 拿到真实结果（晴天 / 稻香 …）。

## 播放（M2）

链路是 `omni.getAudioSource(song, 'standard')` → `new Audio(url).play()`，地址直接来自音源主入口。

```bash
npm run mobile:host                    # 终端 1
npx vite --mode mobile --port 4174     # 终端 2
npm run probe:play                     # 默认 netease 周杰伦
npm run probe:play -- kugou 周杰伦      # 换音源/关键词
```

实测（2026-12-03）：网易云未登录也能取到地址并出声（`m802.music.126.net`，2.5 秒后 `currentTime` 2.43）；
酷狗与 QQ 在未登录时明确回 `no URL` / `no play link`——这两家要登录态才给地址，不是链路问题。

## 网页登录（原生登录的落地方式）

"调起 App 再回跳"需要对方开放平台把我们的包名与签名加进白名单，个人项目拿不到；可行的是
**壳里开一个 WebView 打开平台登录页，登录完成后读 cookie 交回页面**——用户不用第二台手机扫码。

- `LoginWebViewActivity`：手机 UA 打开 `music.163.com/login`，每 1.5 秒读一次 `CookieManager`，
  读到 `MUSIC_U=` 就把整段 cookie 带回（`WebLoginTarget` 里按平台配起点、域与标志名）。
- `AppActivity`：页面可调 `window.ZilqShell.login('netease')`；结果回来后用 `evaluateJavascript`
  调页面的 `window.__zilqLoginResult(provider, cookie)`。
- `src/mobile/nativeLogin.ts`（只在 mobile 构建里装）：写 `online_provider:netease:cookie`，再 `omni.readAccount` 重读账号。
- 只有网易云走这条：它的 cookie 在渲染层；酷狗与 QQ 的会话是 provider 用 `seal` 出来的加密信封，
  要在 `sources/<id>/main` 加"导入 cookie"的 rpc 才能接（还没做）。
- 手机上验证：开发者入口里那颗「打开应用并登录网易云（网页登录）」。

## 当前状态（2026-12-02）

## 网页登录（原生登录的落地方式）

"调起 App 再回跳"需要对方开放平台把我们的包名与签名加进白名单，个人项目拿不到；可行的是
**壳里开一个 WebView 打开平台登录页，登录完成后读 cookie 交回页面**——用户不用第二台手机扫码。

- `LoginWebViewActivity`：手机 UA 打开 `music.163.com/login`，每 1.5 秒读一次 `CookieManager`，
  读到 `MUSIC_U=` 就把整段 cookie 带回（`WebLoginTarget` 里按平台配起点、域与标志名）。
- `AppActivity`：页面可调 `window.ZilqShell.login('netease')`；结果回来后用 `evaluateJavascript`
  调页面的 `window.__zilqLoginResult(provider, cookie)`。
- `src/mobile/nativeLogin.ts`（只在 mobile 构建里装）：写 `online_provider:netease:cookie`，再 `omni.readAccount` 重读账号。
- 只有网易云走这条：它的 cookie 在渲染层；酷狗与 QQ 的会话是 provider 用 `seal` 出来的加密信封，
  要在 `sources/<id>/main` 加"导入 cookie"的 rpc 才能接（还没做）。
- 手机上验证：开发者入口里那颗「打开应用并登录网易云（网页登录）」。

## 当前状态（2026-12-02）

- 能构建、能安装、能打开：页面正常渲染，四个音源都注册上了。
- RPC 垫片已接上，本地文件类接口可用：设置读写、封面/音频缓存、K 歌作品列表、调试状态、下载队列配置。
- 事件通道已通（SSE）：52 个 `onXxx` 走同一条长连接，事件名就是 IPC 通道名；下载进度、宿主日志、"这个宿主没有"的状态都会推。
- 桌面专属接口（窗口、HiFi、Stage/OBS、快捷键）返回"没有"的合理默认值；模组、视频背景、AI、取址下载仍是 unsupported。
- 真正的取链（谁给下载 URL）还没接：`startSongDownload` 现在只要给了 URL 就能下，进度与落盘都验过。
- 取数已通（三家），播放地址与登录还没在手机壳里走过。
