# 移动端开发计划（Android）

> 目标：在手机上保住 **网易云 / 酷狗 / QQ、洛雪与自定义源脚本、官方包装与无感切载体、B 站视频背景、歌词动画**，
> 其余（壁纸、HiFi、遥控窗、Stage/OBS、模组市场、K 歌监听与 GPU 分轨）不做。
>
> 路线：**WebView 壳 + APK 内嵌 Node**（`docs/mobile-porting-fork.md` 的路线 B）。Node 监听 `127.0.0.1`，
> `sources/*/main`、`electron/videoBackground/*`、`electron/songDownload.cjs` 原样跑。
>
> 当前基线：`main@3d56803`（2026-12-04），应用版本 0.9.1（Zilq）。仓库形态：同一个仓库 + `mobile/` 目录。

---

## 0. 已经确定的与还没定的

| 事实 | 来源 | 影响 |
| --- | --- | --- |
| deps 归档必须解包：普通 Node 的 `createRequire` 会"逃出"归档解析到仓库 `node_modules`，装进 APK 后必挂；`@electron/asar` 解 49MB 用 4.3s，之后 worker 0.8s 拉起、`/login/status` 200 | `npm run probe:deps`（桌面，已过） | 首启加一步解包，`sources/netease/main` 零改动 |
| 沙箱页的 `eval + fetch + DecompressionStream` 在 Chromium 里四项全过 | `npm run probe:web`（已过） | 洛雪脚本的运行环境不用重写，只换宿主 |
| `preload` 暴露 197 个顶层接口：rpc 69 / native 37 / drop 91；drop 里 88 个在 `src/` 仍被引用 | `npm run probe:surface` | 能力表（capabilities）是所有后续工作的前置 |
| 整条音频链是 Web Audio（`crossfadeGraph` 的 `createMediaElementSource`、stemMixer/vocalCapture 的 AudioWorklet） | 代码 | 后台播放是唯一的架构级不确定项 |
| **未验证**：Android 上的 `worker_threads` / 本机端口 / 解包耗时；WebView 切后台后 AudioContext 是否推进；`shouldInterceptRequest` 能否担起洛雪出口 | 待跑（探针已就绪） | 决定 M1 的运行时选型与 M2 的播放实现 |

---

## 0.5 当前状态（2026-12-04）

### 已经落地的

| 层 | 内容 | 提交/位置 |
| --- | --- | --- |
| 验证 | 三个前置实验的探针；deps 归档必须解包（49MB 解 4.3s）；沙箱页 eval+解压四项过 | `dev/mobile-probe/`、`b35bf96` 前的探针提交 |
| 工具链 | JDK 17 + SDK 34 + Gradle 8.9（全在 `F://Program//tools//android`）；`npm run probe:android` 自检 | `5bd579b` |
| 方法表 | `shared/hostApi.json`：282 方法 / 52 事件；`npm run hostapi[:check]` | `8bc41b3` |
| 壳 | `mobile/`：WebView + 本机静态服务（固定 8750）、`MainActivity` 开发者入口、原生登录 Activity | `9ff510a`、`f458b92` |
| 运行时 | **libnode（Node 22 + 全 ICU）在设备上跑起来**，解包依赖 + 运行时补丁 | `b66ab92`、`0680ec6`、`b0225bd` |
| 宿主 | 三家音源（netease/kugou/qq）在宿主里加载；播放链路打通，网易云未登录即可出声 | `e441a3e`、`9a4eaa4` |
| 接口 | RPC 垫片（Proxy → HTTP，58/282 实现）；事件走 SSE（下载进度、宿主日志、状态“没有”） | `db3ab00`、`b35bf96` |
| 登录 | 二维码 / 网页登录（壳内读 cookie 回传）/ 手机号验证码 | `7aa4475`、`2b24dfa`、`50b79b0` |
| 设备 | MuMu（adb `127.0.0.1:16384`）装包、首屏、搜索播放、登录页进出 | — |

### 还没做的（按“挡住什么”排序）

| 优先级 | 目标 | 现状 |
| --- | --- | --- |
| P0 | 移动端布局 | 几乎没做：`src/` 里只有 2 处 `MODE === 'mobile'` 分支，界面是桌面布局塞进手机 |
| P0 | 后台播放 | `PlaybackService` 是空壳：没有 MediaSession、没有通知栏控制，`AppActivity` 也不启动它 |
| P1 | 洛雪 + 载体切换 | 完全没接（`MOBILE_SOURCE_MODS` 只有三家）；下载取链、受限歌、无损全押在它上面 |
| P1 | 下载落盘 | 通道通了，UI 路径依赖洛雪取链，且落私有目录用户看不见（未做 SAF 导出） |
| P1 | capabilities 收口 | 没做；91 个 drop 接口里 88 个仍被 `src/` 引用，现在靠宿主返回默认值硬撑 |
| P2 | B 站视频背景 | 没接；依赖 videoBackground 模组 + biliProxy |
| P2 | 事件覆盖 | 52 个事件里真正在推的只有下载进度、宿主日志和几个“没有”状态 |
| P3 | 打包分发 | debug APK 198MB（`assets/node` 79MB + `www` 37MB）；签名、自更新、AGPL 未完 |
| P3 | 稳定性 | 只在 MuMu 跑过；没有真机、没有国产 ROM 数据 |

### 判定点

- 洛雪在隐藏 WebView 里跑不动真实脚本 → 退 node 侧 `vm`，隔离模型重做。
- 后台播放在国产 ROM 上仍被掐 → 上原生 Media3，Web Audio 只留前台增强。

---

## 1. 阶段划分

四个阶段 + 一个收尾。**每个阶段都有可观测的验收，不通过不进下一阶段。**

### M0 · 验证收尾（不写产品代码）

| 任务 | 交付 | 验收 |
| --- | --- | --- |
| M0-1 手机跑 `probe-core`（Termux） | `dev/mobile-probe/node/report-android-arm64-*.json` | 无阻断项；`worker_threads` 与 `listen 127.0.0.1` 通过 |
| M0-2 真机跑后台播放探针 | `report` 里 `verdict: clean` | 锁屏 60 秒，`media`/`ctx` 两个时钟与墙钟差 < 1.5s |
| M0-3 真机跑洛雪沙箱探针（拦截模式） | 四项 PASS | 拦截 + eval + 解压 + 无 `window.electron` |
| M0-4 libnode 选型 | 一份选型记录（预编译 AAR / 自编 / 放弃） | 能起 `node::Start` 并执行 `probe-core` |

**闸门 G0**：M0-1 挂或 M0-4 无解 → 退回路线 A（三家搬服务器），本文档的 M2/M3 需要重写。

工作量：S（主要是装环境与跑）

---

> **M1 进展（2026-12-02）**：`mobile/` 工程已建（原 `dev/mobile-probe/android` 升级），
> `npm run build:mobile` 产出 `dist-mobile/`（31MB），Gradle 打包时同步进 `assets/www`，
> App 用本机 HTTP 服务（`LocalAssetServer`）把产物发给 WebView。已在 Chromium 里冒烟：
> 页面正常渲染、四个音源注册成功、无致命错误（`window.electron` 为 undefined 时走 Web 降级路径）。
> APK 19MB（debug）。
> **RPC 垫片已通**（2026-12-02）：`src/mobile/hostBridge.ts` + `mobile/node/host.mjs`，按 `shared/hostApi.json`
> 的方法路径分派，桌面实测 58/282 实现（本地文件类全通），未实现的方法返回 `unsupported`，
> 桌面专属接口给"没有"的合理默认值，页面从 39 条未捕获异常降到 0。
> **事件通道已通**（SSE，52 个 `onXxx`）：下载进度、宿主日志、桌面专属状态都能推；实测下载 561B 文件收到
> `downloading(0) → downloading(561) → done` 三段进度并落盘。
> **事件通道已通**（SSE，52 个 `onXxx`）：下载进度、宿主日志、桌面专属状态都能推；实测下载 561B 文件收到
> `downloading(0) → downloading(561) → done` 三段进度并落盘。

### M1 · 骨架：能看到界面、能出声

| 任务 | 落点 | 验收 |
| --- | --- | --- |
| M1-1 建 `mobile/` 工程 | 从 `dev/mobile-probe/android` 升级：Gradle + WebView + 前台服务 | `./gradlew assembleDebug` 出 APK，装机可开 |
| M1-2 手机构建产物 | `vite --mode mobile`（独立 base、`target: chrome90`） | 产出 `dist-mobile/`，WebView 能加载 |
| M1-3 接口方法表 | `dev/mobile/hostApi.mjs` 解析 `electron/preload.cjs` → `shared/hostApi.json` | 197 个方法全部有名字、参数个数、通道名 |
| M1-4 node 侧 dispatcher | `mobile/node/host.mjs`：按方法表注册、`127.0.0.1` + token、JSON-RPC | `curl` 能调通 `getSettings` |
| M1-5 渲染层垫片 | `src/mobile/hostBridge.ts`：把 `window.electron` 代理到 RPC | 桌面与手机同一份 `src/`，靠垫片切换 |
| M1-6 首启解包 | node 侧把 `deps.*.asar` 解到私有目录并改写 `packageRoot` | 冷启动到可搜索 ≤ 6s（含解包） |
| M1-7 能力表 | `src/services/platform/capabilities.ts` | 91 个 drop 接口在手机上"明确不支持"，不静默失败 |

**验收（端到端）**：打开 App → 主页渲染 → 搜到一首网易云歌 → 点播放出声（前台）。
工作量：L

---

> **M2 进展（2026-12-03）**：三家音源在宿主里跑起来了。main 入口用最小 `FoliumSourceMainApi` 激活，
> client 模块由本机 HTTP 发出（替代 `folia-mod://`），三家都注册成功；网易云与 QQ 的 API 服务分别起在
> 本机端口上（状态 running），`omni.searchSongs('周杰伦')` 经酷狗拿到真实结果。
> **播放已通**：`omni.getAudioSource` → `Audio.play()`，网易云未登录即可出声（`currentTime` 2.43s @2.5s）；
> 酷狗/QQ 未登录时明确拒绝给地址。`npm run probe:play` 可复跑。
> **登录**：三家扫码在宿主上都能出图、能轮询（`npm run probe:login`，过期自动换码）；"调起 App 回跳"要开放平台
> 资质，做不到，所以改走**壳内 WebView 网页登录 + 读 cookie**，先从网易云做通（cookie 存渲染层，不用改 `sources/`）。
> 酷狗/QQ 要 provider 自己写加密会话，需要给 `sources/<id>/main` 加导入 cookie 的 rpc。

### M2 · 能当播放器用

| 任务 | 落点 | 验收 |
| --- | --- | --- |
| M2-1 后台播放 | 前台服务（`mediaPlayback`）+ `MediaSession` + 音频焦点 + WakeLock | 锁屏 30 分钟不断；来电后能恢复 |
| M2-2 通知栏/锁屏控制 | `useMediaSessionBridge` 接原生通知 | 上一首/下一首/进度可用 |
| M2-3 移动端布局 | 竖屏单列、安全区、手势取代 hover/右键 | 无横向滚动；主要页面一屏内可达 |
| M2-4 三家音源全链路 | 搜索、详情、歌词、歌单、账号（cookie 存 Keystore） | 三家各 20 首歌，播放成功率 ≥ 95% |
| M2-5 性能 | 歌词动画在 WebView 里降级策略 | 中端机 60fps、低端机 ≥ 30fps，不发热掉帧 |

**验收**：连续听 1 小时（含锁屏 30 分钟）不中断、不崩；切歌 < 300ms。
工作量：L（其中 M2-1 是最大不确定项）

---

### M3 · 核心差异：洛雪、载体、B 站

| 任务 | 落点 | 验收 |
| --- | --- | --- |
| M3-1 洛雪沙箱宿主 | Kotlin：隐藏 WebView + `shouldInterceptRequest` + 独立 Cookie + CSP | 导入真实脚本 → 四家搜索 → 取址播放 |
| M3-2 脚本存储 | Keystore 加密私有文件，契约不变 | 重启后脚本与选择保留 |
| M3-3 官方包装 / 无感切载体联调 | 复用 `songCarrier` / `officialSongInfo` / `songPlatforms` | 受限歌自动换载体，不断音、不回跳 |
| M3-4 B 站视频背景 | `electron/videoBackground/*` 原样 + 私有缓存 + 扫码登录 | MV 连续播 10 分钟不崩；切后台自动停 |
| M3-5 切档 | `qualitySwap` 双 deck 在手机上前台可用 | 换档无 audible gap；后台走降级 |

**验收**：洛雪歌能播能下；载体切换在 1 次点击内完成；MV 与歌词同时开不卡。
工作量：L（M3-1 是一次性重写，之后跟版成本低）

---

### M4 · 收尾与发布

| 任务 | 验收 |
| --- | --- |
| M4-1 下载到 SAF（可选）：`songDownload` 写私有目录 + 导出到用户目录 | 下载 20 首后能在系统文件管理器看到 |
| M4-2 体积：裁模型权重、ffmpeg、未用的音源 | APK ≤ 60MB |
| M4-3 签名与自更新：复用 `stable` 滚动通道 | 装旧版能提示并装上新版 |
| M4-4 文档与合规：AGPL 源码随包、隐私说明（cookie 不出设备） | 仓库内 `mobile/README.md` + Release 说明 |

工作量：M

---

## 2. 工作分解（按代码区域）

| 区域 | 要做什么 | 量级 |
| --- | --- | --- |
| `src/`（共享） | 能力表、`hostBridge` 垫片、移动布局、桌面入口按能力隐藏 | M |
| `electron/preload.cjs` | 抽方法表（不改变桌面行为） | S |
| `mobile/`（新） | Gradle 工程、WebView 宿主、前台服务、洛雪沙箱、签名配置 | L |
| `mobile/node/` | node 启动器、dispatcher、解包、路径映射 | M |
| `sources/*/main` | 不动逻辑，只换注入（目录、seal、storage） | S |
| `electron/videoBackground` | 不动，缓存目录与登录态换实现 | S |
| `dev/dedicatus` | 新模块登记（存储键、IPC 通道、边界） | S |

---

## 3. 决策闸门

| 闸门 | 触发条件 | 决策 |
| --- | --- | --- |
| G0 | Termux 的 `worker_threads` / 本机端口挂 | 退路线 A：三家搬服务器，客户端只做 UI + 洛雪沙箱 |
| G1 | 锁屏 30 分钟后 AudioContext 停 | 上原生 Media3：Web Audio 只做前台增强，无缝换档与分轨降级 |
| G2 | 隐藏 WebView 跑不动真实脚本（CSP/eval/拦截任一） | 洛雪改为 node 侧 `vm` 执行，隔离模型重做（工作量大，需重估） |
| G3 | libnode 自编成本过高 | 只保留"三家 + 歌词 + 下载"，洛雪与 B 站放弃 |

---

## 4. 不做的事（明确列出，避免反复讨论）

- 桌面壁纸、HiFi（mpv/独占输出）、遥控窗、Stage API、Lyric API、OBS、Discord、托盘/快捷键/自动更新壳
- 模组市场与 Node 模组的完整能力（只保内置音源）
- 本地音乐库导入（SAF 之后再说）
- K 歌的实时监听与 GPU 分轨（评分/录音可留，见 `docs/mobile-porting-fork.md` 4.7）
- iOS（没有可行路径）

---

## 5. 风险与对策

| 风险 | 影响 | 对策 |
| --- | --- | --- |
| libnode 版本与 `engines: >=24` 不匹配 | 三家包跑不起来 | M0-4 先定运行时，必要时降 `engines` 或换包版本 |
| 上游每天提交，双份跟版 | 长期成本 | `mobile` 分支只允许改 `mobile/` 与少量适配点；`main` 上的业务改动必须保持宿主无关 |
| WebView 音频在国产 ROM 上的差异 | 后台播放"有的机型行有的不行" | M2-1 至少在两个 ROM 上验；用前台服务 + 音频焦点双保险 |
| 公开分发 APK 的版权与合规 | 下架/纠纷 | 自用与小范围分发优先；AGPL 源码同仓；不预置任何第三方脚本 |
| APK 体积 | 安装门槛 | 不打包模型与 ffmpeg；音频解码走系统 |

---

## 6. 下一步（立刻可做）

1. M0-1：手机 Termux 跑 `probe-core.mjs`（`npm run probe:serve` 分发）。
2. M1-3/M1-7：`hostApi.json` 生成器 + `capabilities.ts` —— 两件都不依赖真机结果，可以并行开工。
3. 开 `mobile` 分支，把 `dev/mobile-probe/android` 提到 `mobile/`，先跑通"加载 dist 的 WebView"。
