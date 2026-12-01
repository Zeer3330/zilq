# 移动端方案（fork 视角）：保住三家音源 / 洛雪 / 载体 / B 站背景 / 歌词

> 面向决定：**要不要做手机版、走哪条路、每一项要动哪些代码。**
>
> 上游现状与两个社区仓库的横向对比见 `docs/mobile-porting-research.md`（2026-11-29 快照）；
> 分阶段的任务、验收与决策闸门见 **`docs/mobile-dev-plan.md`**。
> 这一份只谈**本仓库**（fork）：你要保的那几项，在桌面端分别落在哪一层，搬到 Android 要换掉什么。
>
> 结论一句话：**要保的那几项，在桌面上本来就是「一个跑在 Node 里的服务」，所以能不能保，等于「能不能让这坨 Node 代码在手机上跑」，而不是「界面要不要重写」。**

---

## 0. 目标清单与各自的卡点

| 要保的 | 桌面实现（证据） | 手机上缺什么 | 判断 |
| --- | --- | --- | --- |
| 网易云 / 酷狗 / QQ | `sources/<id>/main/`：网易云在 `worker_threads` 里跑 `@neteasecloudmusicapienhanced/api`；酷狗跑 `KuGouMusicApi` 包（`kugouApiBridge.cjs`）；QQ 是自家 backend，另有 Vercel 形态 `api/qq.js` | 一个能跑 Node 包与工作线程的运行时 | 有 Node 就零改动 |
| 洛雪 + 自定义源脚本 | 脚本跑在**隐藏 BrowserWindow**（`sources/lxmusic/main/sandboxHost.ts`），`intercept` 本地应答 + 受控出口，CSP `default-src 'none'` | 一个隐藏 WebView + 原生请求拦截 | 可用 Android WebView 1:1 重写 |
| 官方包装（洛雪歌按平台 id 取官方信息/歌词） | 纯渲染层：`officialSongInfo.ts`、`lxOfficialLyrics.ts`、`songPlatforms.ts` | 无 | 原样保留 |
| 无感切载体 | `songCarrier.ts` + `carrierTried.ts` + `usePlaybackQueueController` | 无（前提是两家音源都在线） | 原样保留 |
| B 站视频背景 | `electron/videoBackground/`：`biliProxy` 监听 `127.0.0.1` 补 Referer/UA、透传 Range；`biliCache` 写盘；`biliSign` 纯算法 | 一个本机 HTTP 服务 + 可写目录 + 登录态加密存储 | 有 Node 就零改动 |
| 歌词动画 / 主题 | 纯渲染层（Three.js / shader / WebGL） | 无，只有性能与触摸适配 | 原样保留 |
| （顺带）K 歌评分、录音、混音 | `src/karaoke/*` 纯 TS；导出走 `ffmpeg`（`electron/karaokeExport.cjs`） | 无，导出改 MediaRecorder 直出 m4a | 评分/录音能保，实时监听与 GPU 分轨不保 |

这七项里，**六项的最后一步都卡在同一件事上：手机上有没有一个能跑 Node 代码的地方。**

---

## 1. 决定性事实：这些能力在桌面上就是「本地 Node 服务」

- 网易云：`neteaseApiHost.cjs` 起 `worker_threads`，线程里加载 NeteaseCloudMusicApi 包，监听本机端口，渲染层经 `folium.rpc` 调。
- 酷狗：`kugouApiBridge.cjs`（734 行）从 deps 归档里加载 `KuGouMusicApi` 包，本质也是一个 Node 服务。
- QQ：`qqBackend.cjs` 同形态，另外已经被编译成 `api/qq.js`，可以跑在 Vercel。
- 洛雪：沙箱是一个**隐藏窗口 + 本地拦截器**，是「一个浏览器进程 + 一个本地出口」。
- B 站：`biliProxy.cjs` 直接 `require('node:http')` 起服务器，补 Referer 后把字节流给 `<video>`。
- 下载：`songDownload.cjs` 全程主进程 `net.fetch` + `fs` 写盘。

也就是说，桌面版的「后端」已经是一个**自带 HTTP 边界的服务集合**，只是现在刚好寄生在 Electron 主进程里。手机端要做的不是重写它，而是给它换一个宿主。

另一件好事：`sources/*/main` 里**没有一处 `require('electron')`**，它们只吃注入进来的 `FoliumSourceMainApi`（`api.seal` / `api.legacy.store` / `api.rpc` / `api.diagnostics`）。这意味着宿主可以换实现，音源代码不用动。

---

## 2. 两条路，选一条

### 路线 A：客户端 + 远程后端（三家搬服务器）

- 做法：把网易云 / 酷狗 / QQ 三个 Node 服务部署到一台机器（或 Vercel + Docker 混合），App 里配 `VITE_*_API_BASE`；洛雪、B 站仍要在本地补原生。
- 保住：三家音源、官方包装、无感切载体、歌词动画、洛雪（要写隐藏 WebView）、B 站（要写原生代理）。
- 代价：**用户得自建三个后端**，cookie 会过你的服务器；离线不可用；洛雪脚本与 B 站代理仍要从零写 Android 侧。桌面版那套 `sources/*/main` 在手机上完全用不上，等于维护第二套取数实现。

### 路线 B：WebView 壳 + 内嵌 Node 运行时（推荐）

- 做法：`dist` 原样进 WebView；同一份 `sources/*/main`、`electron/videoBackground/*`、`electron/songDownload.cjs` 在 APK 内的 libnode 里跑，监听 `127.0.0.1`；渲染层的 `window.electron` 换成一个通用 RPC 垫片（HTTP/WS 到本机 Node）。
- 保住：上面那张表**几乎全保**——三家、洛雪（沙箱换成 Android WebView）、载体、包装、B 站（`biliProxy` 不用改，WebView 直接播 `127.0.0.1` 的流）、下载、歌词动画。
- 代价：包体（可裁掉 249MB 模型与 ffmpeg 后可控）、Kotlin + Node 双栈、`asar` 与 `worker_threads` 要验证。

| 维度 | A 远程后端 | B 内嵌 Node |
| --- | --- | --- |
| 你的主进程代码复用 | 0（重写或部署两套） | 基本 100% |
| 用户是否要自建服务 | 是（三台） | 否 |
| cookie 是否出设备 | 是 | 否 |
| 离线 | 不可用 | 可用（除平台本身要网） |
| 洛雪 / B 站 | 仍要写原生 | B 站零改动，洛雪写一次 |
| 包体 | 18MB 级 | 100MB 级 |
| 跟版成本 | 双实现 | 单实现，但每个上游版本要重打 APK |

**推荐 B。** 理由不是「功能多」，是「你 396 个改动文件的价值全在主进程这一层」：换宿主能留下它们，换架构要重写它们。

---

## 3. 推荐架构

```
Android App
├── WebView（原 dist，渲染层几乎不动）
│   └── window.electron 垫片 ── HTTP/WS ──┐
├── Node（libnode，127.0.0.1:随机端口）  ←┘
│   ├── sources/{netease,kugou,qq,lxmusic}/main   （原样）
│   ├── electron/videoBackground/*                 （原样，含 biliProxy）
│   ├── electron/songDownload.cjs、transcode/*     （原样，路径换成应用私有目录）
│   └── 路由：folia-mod:// → http://127.0.0.1:<port>/mod/...（协议换 HTTP）
├── Kotlin 原生层
│   ├── 洛雪沙箱：隐藏 WebView + shouldInterceptRequest → OkHttp（对应 intercept）
│   ├── 前台服务 + MediaSession + 音频焦点 + WakeLock（后台播放）
│   ├── Android Keystore（对应 safeStorage）
│   └── SAF（可选：本地库、下载导出到用户可见目录）
└── 裁掉：wallpaper / hifi / remoteControl / stageApi / lyricApi / obs / discord / updater / 托盘 / 全局快捷键 / 透明导出 / Steam Audio / 屏幕取色 / 模组市场
```

要点：Node 监听 `127.0.0.1` 之后，**桌面上所有「本机 HTTP」的东西天然成立**——`biliProxy` 的 `http://127.0.0.1:<port>/v/<token>`、`folia-mod://` 的媒体 Range、`audioEgress` 的签名地址，WebView 都能直接取。这是路线 B 最省事的地方。

---

## 4. 逐项落地要点

### 4.1 三家音源（改动最小，风险在运行时）

- 能力注入：`app.getPath('userData')` → 应用私有目录；`safeStorage` → Keystore 包装的同形状对象（`api.seal` 的 `isEncryptionAvailable` 语义保留）。
- **必须验证 `worker_threads`**：网易云整套靠它（`neteaseApiHost.cjs` 的 `SHARE_ENV` 也要在）。
- **必须验证 deps 归档**：`@folia/source-deps` 读的是 `deps.<指纹>.asar`，libnode 没有 Electron 的 asar 补丁，要么解包成目录，要么保留 asar 读法并自带 `asar` 解析。
- 酷狗 `KuGouMusicApi` 里有依赖 Node 版本的部分，跟着 libnode 版本走；先跑通登录 + 取址两条链路再谈其他。

### 4.2 洛雪与自定义源脚本（唯一需要新写宿主的一处）

桌面的隔离靠四样东西，Android 都有对应物，但要一样样对：

| 桌面 | Android 对应 |
| --- | --- |
| `api.windows.hidden` 隐藏窗口 | 不可见 WebView（`setVisibility(GONE)`，仍需 attach 才能执行） |
| 独立分区 `folia-lxmusic-sandbox` | 独立 WebView 实例 + 不复用 CookieManager |
| 分区 `intercept` 本地应答 | `WebViewClient.shouldInterceptRequest` → 原生出口 |
| `executeJavaScript(sandbox.cjs)` | `evaluateJavascript` |
| CSP `default-src 'none'` + `sandbox allow-scripts` | 用 `loadDataWithBaseURL` 注入 CSP meta + 关掉 JS 之外的接口 |
| WebRTC / 弹窗 / 下载禁用 | `WebSettings` 与 `WebChromeClient` 逐项关 |

脚本原文、清单、当前选择现在存在 `api.storage`（宿主侧 electron-store）。Android 上换成 Keystore 加密的私有文件即可，**契约不变**。

风险点：`lx.utils.zlib` 用页面的 `DecompressionStream`（WebView 有），`eval` 要开（混淆脚本），这条要确保 CSP 放行——桌面上是「只放行内联脚本与 eval」，Android 侧照抄。

### 4.3 官方包装与无感切载体（零改动）

- `songPlatforms.ts` 是唯一平台表，`officialSongInfo` / `lxOfficialLyrics` / `songCarrier` 都读它，纯渲染层。
- 唯一前提：洛雪与对应官方音源**同时在设备上可用**。三家走 4.1，洛雪走 4.2，两者都成立它就成立。
- 注意：载体切换会触发取址、切档（`qualitySwap` 双 deck），这两条依赖播放通道（见 4.5）。

### 4.4 B 站视频背景（零改动，只换存储）

- `biliProxy` / `biliClient` / `biliSign` / `biliTrack` / `biliCache` 全部原样跑在 Node 侧，`127.0.0.1` 的 URL 交给 WebView 的 `<video>`。
- 换掉三处：缓存目录（私有目录 + 配额）、登录态（`biliCredential` 走 Keystore）、`biliLogin` 的扫码窗口（原生 Activity 或 WebView 内嵌）。
- 不做：悬浮小窗（`FloatingVideoWindow`）——那是桌面窗口概念；背景层（`MvBackgroundLayer`）保留。
- 风险：MKV/HEVC 硬解机型差异、后台播放时视频解码耗电。建议默认只在前台用，切后台自动停。

### 4.5 播放与后台（唯一的架构级不确定）

现状：`crossfadeGraph.ts` 用 `createMediaElementSource`，分轨/录音用 AudioWorklet，全是 **Web Audio**。Android 上：

- 前台：完全没问题，双 deck、无缝换档、音质切换都能跑。
- 后台：WebView 被切后台后 AudioContext 是否继续，取决于机型与前台服务；**必须实测**。三条兜底，按代价从低到高：
  1. 前台服务 + WakeLock 保活（Folia-CE 的做法，成本最低）；
  2. 通知栏/锁屏用 `navigator.mediaSession`（已有 `useMediaSessionBridge`），控制命令经 WS 回到 WebView；
  3. 原生 Media3 接管出声，Web Audio 只做前台增强——代价是无缝换档与分轨要在原生重做，不建议第一版就上。

### 4.6 歌词动画（零改动）

纯渲染层，只需要：竖屏布局、安全区、`useMediaQuery` 已有、触摸手势替代 hover/右键、降低低端机粒子数量。WebGL 在 Android WebView 走 GPU，性能足够；注意 `frontend-runtime-guardrails` 里的约束在手机上更要守。

### 4.7 K 歌（可选，低成本那部分值得保）

- 能保：`scoring.ts` / `autoAlign.ts` / `pitch.ts` / `mixStems` / `loudness`（纯数组运算，Node 里都能测）、`MediaRecorder` 分段录音。
- 导出：删掉 `ffmpeg` 依赖，`MediaRecorder` 直出 m4a（或 `mixStems` 结果用 `AudioEncoder`）。
- 不保：实时监听（WebView 输入延迟 100ms+，必须 Oboe/AAudio）、`htdemucs_gpu` 分轨（WebGPU + 显存 + 发热，按机型白名单再谈）。

---

## 5. 开工前必须先做的三个实验

> **M0 现状（2026-12-01）**：探针工程在 `dev/mobile-probe/`，桌面侧已跑出结果——
> deps 归档必须解包（`createRequire` 会"逃出"归档解析到仓库 node_modules，49MB 解包 4.3 秒后 worker 0.8 秒拉起）；
> 沙箱页的 `eval + fetch + DecompressionStream` 已在 Chromium 里跑通。
> 原生拦截与切后台行为仍需真机。

1. **libnode 能力探针**：`worker_threads`（+`SHARE_ENV`）、`net`/`http` 监听 `127.0.0.1`、`crypto`、`zlib`、`fs` 私有目录、asar 读取。跑通 `sources/netease/main` 的 `backend.start()` 即算过。
2. **WebView 后台播放探针**：前台服务 + 播放，锁屏 5 分钟，看 AudioContext 是否还推进、`currentTime` 是否连续。
3. **隐藏 WebView 沙箱探针**：加载 `sandbox.cjs`，让一个真实洛雪脚本取一次地址，确认 `shouldInterceptRequest` 能应答二进制与重定向、`eval` 没被 CSP 挡。

三个都过 → 路线 B 成立，剩下的都是工作量；任一不过 → 退到路线 A 或砍掉对应功能。

---

## 6. 代码改造清单

| 位置 | 改什么 | 量级 |
| --- | --- | --- |
| 新增 `src/services/platform/capabilities.ts` | 宿主能力表（electron / web / android），UI 统一读它，桌面专属入口不再「静默降级」 | 小，但是所有后续的前置。接口面实测：`preload` 暴露 197 个顶层接口，其中 91 个属于「手机不提供」，而这 91 个里 **88 个在 `src/` 里仍被引用**——清单见 `docs/mobile-host-surface.md`（`npm run probe:surface` 生成） |
| `electron/preload.cjs` | 抽出一份「方法表」，桌面用 ipcRenderer，Android 用 HTTP/WS 转发（约 200 个方法，形状一致） | 中 |
| `electron/main.cjs` | 把 app/window/IPC 依赖与业务启动分离，业务部分能脱离 Electron 启动 | 中 |
| `electron/modSystem/modProtocol.cjs` | `folia-mod://` 换 `http://127.0.0.1:<port>/mod/...` | 小 |
| `sources/*/main` | 只换注入：目录、seal、storage | 小 |
| `sources/lxmusic/main/sandboxHost.ts` | 新增 Android 宿主实现（Kotlin 侧） | 大，一次性的 |
| 播放 | 前台服务、MediaSession 桥、音频焦点 | 中 |
| 裁撤 | wallpaper / hifi / remote / stage / lyricApi / obs / discord / updater / 托盘 / 快捷键 / 透明导出 / Steam Audio / 屏幕取色 / 模组市场 | 主要是「不打包」 |

---

## 7. 里程碑

- **M0（验证）**：三个实验 + 一个能出声的最小壳。产出一份「能不能做」的确定答案。
- **M1（能用）**：三家音源 + 歌词动画 + 后台播放 + 锁屏控制。到这里已经是可日常使用的播放器。
- **M2（你要的核心差异）**：洛雪脚本 + 官方包装 + 无感切载体。
- **M3（锦上添花）**：B 站视频背景（含缓存与扫码登录）。
- K 歌按 4.7 挂在 M2 之后，可独立取舍。

---

## 8. 风险

- **跟版**：上游几乎每天提交，APK 每次都要重打；396 个文件的分叉会放大冲突面。移动分支要单独一条长期分支，别指望随时同步。
- **libnode 版本**：ABI 与 Node 版本绑定，`engines: >=24` 在当前 Android 端运行时里通常达不到；先确认目标运行时版本能不能跑三家包，再定基线。
- **包体与体积纪律**：模型权重（249MB）与 ffmpeg 全部不进 APK；`KuGouMusicApi`、NeteaseCloudMusicApi 的依赖树要算清楚。
- **分发与版权**：三家取数方式在灰色地带；桌面是「用户自己跑」，公开分发 APK 性质不同。AGPL-3.0 要求分发时提供完整对应源码（含 Android 侧改动）。
- **安全**：洛雪脚本是不可信代码，Android 侧的隔离必须逐项对齐桌面（无 preload、无 cookie、CSP、仅一条出口），不能因为「反正是手机」放宽。
