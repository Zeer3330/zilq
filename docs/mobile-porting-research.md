# Folia 手机端调研报告

调研时间：2026-11-29
调研对象：上游仓库、官方示范仓库、两个活跃社区移植仓库，以及本仓库（当前 checkout）的代码边界
结论有效期：随上游演进会变；仓库数据取的是当时的 GitHub API 快照

---

## 一、结论摘要

1. **官方没有原生手机端，也没有移动端计划。** 上游 README 的「移动端」一节给的只有三条路：PWA（推荐）、社区移植版、自行用 Capacitor 打包。官方示范仓库 `chthollyphile/folia-sonnet` 的 README 原文写着「不是官方 Android 客户端，也不代表 Folia 主项目的移动端计划」，且仓库**已归档**（archived），基于 0.6.7，不再同步上游。
2. **社区已经跑出两条成熟度不同的 Android 路线**：`whycfawa/folia-android`（轻量 Capacitor 壳 + 原生补齐，375★，今天还在发版，直接给 APK）和 `Folia-CE/folia-sonnet`（重型方案，APK 内塞 Node 运行时 + onnxruntime + 原生登录桥，221★，只给源码）。两者的取舍几乎覆盖了所有可行的技术选择。
3. **手机端「一定支持不了」的功能集中在三类**：一类是桌面操作系统才有的宿主能力（壁纸、全局快捷键、任务栏、托盘、多窗口遥控、系统代理、自动更新）；一类是必须跑桌面原生二进制或子进程的（mpv HiFi 直通、ffmpeg 透明视频导出、Steam Audio、Apple Music companion 宿主）；一类是官方只在桌面实现的六个在线音源（波点、汽水、Spotify、YouTube Music、飞牛、洛雪）。
4. **PWA 路径有一个硬门槛不是「体验差」而是「直接不可用」**：本地音乐库导入依赖 `showDirectoryPicker()` + `navigator.storage.getDirectory()`，手机浏览器不满足，代码会直接判为不支持。iOS 上这条无解（Safari 两个 API 都没有），Android 上也只有换成原生壳才能补。
5. **对想在主仓库做手机端的开发者来说，渲染层的地基是好的**：`window.electron` 全程可选、平台判定集中在一个文件、MediaSession 已实现、音源模组已经是 `core/client/main` 三层且已有 Web 复用先例（`src/services/onlineMusic/web/`）。真正的工作量在「宿主能力降级」和「音源取数通道」，不在界面重写。

---

## 二、官方现状：三条路径，没有原生客户端

上游 `README.md` 的「移动端」原文（第 167-176 行）：

| 方式 | 官方说明 |
| --- | --- |
| PWA（推荐） | 部署 Web 版或自托管版后，在 Chrome for Android / iOS Safari 里「添加到主屏幕」 |
| 社区移植版（Android） | 指向 `folia-ce/folia-sonnet`、`whycfawa/folia-android`，并声明「均为第三方项目，功能会与官方 PC 版存在差异」 |
| 自行打包（Android） | 用 Capacitor 把 Web 版打成 APK，参考示范仓库 `chthollyphile/folia-sonnet` |

同一份 README 在「模组系统（Folium 2）」一节写明：**「模组系统仅桌面版可用」**。

PWA 不是「随便说说」：`vite.config.ts` 里确实配了 `vite-plugin-pwa`（`registerType: 'autoUpdate'`、`display: 'standalone'`、`maximumFileSizeToCacheInBytes: 12MB` 的预缓存）。也就是说 PWA 是正经实现的、可安装可离线的，只是它的能力上限由浏览器决定。

---

## 三、仓库谱系与活跃度

| 仓库 | 定位 | 基线版本 | ★ / fork | 维护状态 | 分发 |
| --- | --- | --- | --- | --- | --- |
| `chthollyphile/folia-major` | 上游主线（Electron + Web） | 0.8.0 | 13,749 / 1,478 | 活跃（2026-11-29 仍在提交） | Releases 全平台安装包 |
| `chthollyphile/folia-sonnet` | **官方示范**：Capacitor Android 壳 | 0.6.7 | 17 / 31 | **已归档**（archived），2026-07-29 后无更新 | 明确不提供 APK |
| `Folia-CE/folia-sonnet` | 社区重型方案（Node-in-APK） | 0.7.29（社区版 0.7.29.2） | 221 / 31 | 活跃，130 个 open issue | 只有源码，无 Release |
| `whycfawa/folia-android` | 社区轻量方案（Capacitor 壳 + 原生补齐） | 分支 `android-0.7.22`，最新包标 0.8.2 | 375 / 30 | 活跃，2026-11-29 刚发 `.522` | 直接给 APK（18.4MB） |

几个值得注意的细节：

- **官方示范仓库已归档**，这基本等于官方对「Capacitor 打包」这件事的最终表态：给个能跑的最小示范，不承担维护。谁要用谁 fork。
- `whycfawa/folia-android` 的 APK 只有 **18.4MB**，说明它没有把 Node 运行时、AI 模型、原生分析库塞进去——它是一个「Web 界面 + 原生补齐播放能力」的壳。
- `Folia-CE/folia-sonnet` 的 README 自述包体从 266MB 压到约 196MB，代价是安装时系统解压。它走的是「把桌面主进程的能力整套搬进 APK」的路线。
- `Folia-CE/folia-sonnet` 的参考项目一节把整个谱系列全了，包括 `RemnantCloudGodofWar/folia-android`（手机适配布局参考）、`EasonLai96/folia-major` 的 `android-v23`（YouTube Music 真账号登录）、`Timingyyds/Mineradio-Android`（Node 运行时进 APK 的 assets 布局参考）。要动手之前，这几份是必读的二手资料。

---

## 四、四条技术路线的真实取舍

### 路线 A：PWA（官方推荐，成本最低）

- **得到什么**：几乎全部界面与歌词渲染、主题、AI 主题（需自建代理）、Navidrome、在线音源（需自建后端）、MediaSession 通知栏控制、离线缓存。
- **拿不到什么**：本地音乐目录导入、桌面级后台播放保障、原生锁屏歌词、模组系统、桌面音源、所有系统集成。
- **代价**：需要部署网易云 / 酷狗 / QQ 三个 API 服务（`VITE_NETEASE_API_BASE`、`VITE_KUGOU_API_BASE`、`VITE_QQ_API_BASE`），以及 AI 主题用的 `VITE_FOLIA_API_BASE`。对普通用户来说这不是「装个 App」，是「自建一套服务」。

### 路线 B：Capacitor 壳（`whycfawa` 路线）

- **做法**：Web 构建产物塞进 Capacitor，用原生插件补前台服务、媒体通知、锁屏、安全区、本地文件选择。
- **得到什么**：可安装 APK、18MB 的轻包、接近原生的播放与锁屏体验、本地音乐（走 SAF/MediaStore 而非 File System Access API）。
- **拿不到什么**：模组系统（README 明确「node 模组在移动版不可用，默认关闭」）、桌面音源、桌面系统集成。
- **隐形成本**：每次上游大改都要跟版本；音源仍然需要一个后端（或像 `Folia-CE` 那样另写原生桥）。

### 路线 C：Node-in-APK（`Folia-CE` 路线）

- **做法**：把 libnode 打进 APK，主进程代码在手机上跑起来，模组、音源、原生分析全部保留；登录用原生桥（OkHttp + 系统 Cookie 罐）直发请求，不依赖自建后端。
- **得到什么**：功能最接近桌面版；官方音源模组能装；Folium 模组能跑；甚至做了 ColorOS 原生锁屏歌词、动态歌词壁纸、状态栏歌词。
- **拿不到什么**：汽水音乐（签名依赖 Windows 原生模块 `bdms.node` / `metasecml.dll`，README 明确「Android 端暂不可用」）；YouTube Music 的个人曲库/推荐/收藏/红心（README 明确「界面上会直接说不支持」）；Apple Music companion；壁纸模式的桌面实现；HiFi mpv。
- **代价**：196MB 包体、原生层要维护 Java/Kotlin + Node 双栈、上游每个版本都要重新移植。这是三个社区方案里最重的。

### 路线 D：原生重写（不推荐）

歌词动画引擎（Three.js/shaders/WebGL + 自定义排版测量）是 Folia 的核心资产，重写等于换一个项目。没有任何社区仓库走这条路。

---

## 五、功能矩阵：手机端到底能到什么程度

图例：✅ 可用　⚠️ 受限/需额外条件　❌ 不可用

### 5.1 播放与歌词核心

| 功能 | 桌面 | PWA | Capacitor 壳 | 说明 |
| --- | --- | --- | --- | --- |
| 沉浸式歌词渲染 / 歌词动画 / 主题 | ✅ | ✅ | ✅ | 纯渲染层，WebGL + Web Audio，手机性能足够 |
| 播放页可视化 | ✅ | ✅ | ✅ | 同上 |
| 通知栏 / 锁屏基础控制 | ✅ | ✅ | ✅ | `src/hooks/useMediaSessionBridge.ts` 已实现 MediaSession |
| 后台 / 息屏连续播放 | ✅ | ⚠️ | ✅ | PWA 受浏览器省电策略；原生壳用前台服务（`Folia-CE` 做了） |
| 原生锁屏歌词（系统渲染） | ❌ | ❌ | ⚠️ | 只有 `Folia-CE` 在 ColorOS 16+ 做了，其他 ROM 空操作 |
| 播放时保持常亮 | ✅ | ⚠️ | ✅ | 桌面用 Electron display sleep blocker；Web 需 Wake Lock API |
| 智能动感（automix） | ✅ | ⚠️ | ⚠️ | 见 5.4，CPU 兜底在浏览器里永久为 null |

### 5.2 音源

| 音源 | 桌面 | PWA | Capacitor 壳 | 根因 |
| --- | --- | --- | --- | --- |
| 网易云 | ✅ | ⚠️ 需后端 | ✅（社区做了原生桥） | 桌面跑本地 API 服务；Web 版要 `VITE_NETEASE_API_BASE` |
| 酷狗 | ✅ | ⚠️ 需后端 | ✅ | 同上 |
| QQ 音乐 | ✅ | ⚠️ 需后端 | ✅ | 同上；Vercel 形态支持微信/手机 QQ 扫码 |
| Navidrome | ✅ | ✅ | ✅ | Subsonic 公开协议，直连用户服务器 |
| 波点 | ✅ | ❌ | ❌ | `sources/bodian/README.md`：仅桌面端，网页版没有，Docker 里也没有 |
| 汽水音乐 | ✅ | ❌ | ❌ | `sources/qishui/README.md`：仅桌面；签名依赖 Windows 原生模块 |
| Spotify | ✅ | ❌ | ❌ | `sources/spotify/README.md`：仅桌面，本机回跳 `127.0.0.1:5588` + 系统代理分区 |
| YouTube Music | ✅ | ❌ | ⚠️ | 仅桌面；`Folia-CE` 用原生登录 Activity 重做，且个人曲库/收藏/红心不支持 |
| Apple Music | ✅ | ❌ | ❌ | `sources/appleMusic/README.md`：macOS/Windows 的 WebView2 / WKWebView 宿主程序 |
| 飞牛音乐 | ✅ | ❌ | ❌ | 仅桌面：Node `http` 直连 NAS + 放行自签名证书 + `folia-mod://` 自定义协议 |
| 洛雪音源 | ✅ | ❌ | ❌ | 仅桌面：沙箱窗口跑用户导入的第三方脚本 |

一句话：**手机端能稳定拿到的只有「三家国内平台 + Navidrome」，且三家都依赖一个额外后端或一套原生桥。** 桌面独有的六个音源是产品差异，不是可以「想办法绕过去」的工程问题。

### 5.3 本地音乐与文件

| 功能 | 桌面 | PWA | Capacitor 壳 | 根因 |
| --- | --- | --- | --- | --- |
| 本地目录导入 / 扫描 | ✅ | ❌ | ✅ | `src/services/localLibraryAvailability.ts` 硬性要求 `showDirectoryPicker` + `navigator.storage.getDirectory`；手机浏览器不满足 |
| 同名歌词/封面识别 | ✅ | ❌ | ✅ | 依赖上一行 |
| 歌曲下载到指定目录 | ✅ | ❌ | ⚠️ | 桌面由主进程写盘；PWA 无目录写入；原生壳需 SAF |
| 缓存目录选择 | ✅ | ❌ | ❌ | 桌面文件系统概念；PWA 只能 OPFS，没有「选目录」 |
| 运行时日志写文件 | ✅ | ❌ | ❌ | 同上 |

### 5.4 AI 与分析

| 功能 | 桌面 | PWA | Capacitor 壳 | 根因 |
| --- | --- | --- | --- | --- |
| AI 主题生成 | ✅ | ⚠️ | ⚠️ | 桌面走主进程（免 CORS、密钥不进渲染层）；Web 需 `VITE_FOLIA_API_BASE` 自建代理 |
| 智能动感：CPU 兜底（beat_this / htdemucs） | ✅ | ❌ | ⚠️ | `src/services/analysis/beatThis.ts:465` 只在 `window.electron.runBeatThis` 存在时可用，注释写明浏览器版「permanent answer」是 null |
| 智能动感：GPU 路径 | ✅ | ⚠️ | ⚠️ | 需要 WebGPU；Android Chrome 较新版本有，iOS 视系统版本，低端机不稳 |
| 场景声学（Steam Audio） | ✅ | ❌ | ❌ | 原生模块 + 主进程 `electron/acoustics/` |
| 场景屏幕取色 | ✅ | ❌ | ❌ | 桌面截屏（`electron/scenes/screenCapture.cjs`） |
| 性能自检窗 | ✅ | ❌ | ❌ | Electron 多进程内存指标 |
| 歌词分段 / 歌词代理 | ✅ | ⚠️ | ⚠️ | 代理转发需要主进程或自建 API |

### 5.5 系统集成（这一类是「一定支持不了」的主体）

| 功能 | 桌面实现 | 手机 |
| --- | --- | --- |
| 桌面壁纸模式（Windows/macOS 注入、点击穿透、图标层、鼠标监控） | `electron/wallpaper/*` | ❌ 手机没有这个宿主概念；`Folia-CE` 的「动态歌词壁纸」是重写的 Android WallpaperService，不是复用 |
| HiFi 原生直通（mpv 子进程、WASAPI/ASIO/ALSA 独占、DoP） | `electron/hifi/` + `src/services/hifi/README.md` | ❌ 手机没有 mpv 子进程，也没有这套独占输出通道 |
| 遥控窗（置顶、点击穿透、指针进出、跨窗口播放交接） | `electron/remoteControl*` | ❌ 多窗口是桌面概念 |
| OBS 浏览器源 | `electron/obs*`，本地 HTTP + 令牌 | ❌ 手机无 OBS 对端，PWA 也无法监听端口 |
| Lyric API（`127.0.0.1` HTTP 服务） | `electron/lyricApi.cjs:155` | ❌ Service Worker 不能开 TCP 端口 |
| Stage API（外部播放器联动，`127.0.0.1`） | `electron/stageApi.cjs:2341` | ❌ 同上 |
| Discord Rich Presence | `electron/discordPresence.cjs` | ❌ 桌面 IPC |
| 全局快捷键 / 任务栏缩略图按钮 / Dock 菜单 / 托盘 | `globalShortcuts.cjs`、`windowsThumbar.cjs`、`macDockMenu.cjs` | ❌ 操作系统概念 |
| 自动更新（通道 + 镜像 + 下载安装） | `updateChannels.cjs` 等 | ❌ 手机走商店或手动装 APK |
| 透明视频导出（ffmpeg 子进程 + 离屏渲染 + 分块写盘） | `electron/alphaExport/` | ❌ PWA 不可能；原生壳要自己移植 ffmpeg |
| 语音输入时暂停（Windows 麦克风占用） | `electron/voiceInputPause.cjs`，`runsOnWindows()` 门控 | ❌ 桌面专属 |
| 多显示器壁纸选择 / 屏幕设备枚举 | `wallpaperDisplay.cjs` | ❌ |
| 模组系统（Folium，Node 入口 + ffmpeg + 原生确认窗） | `electron/modSystem/` | ❌ 官方口径「仅桌面版可用」；`whycfawa` 也只保留 JS 模组、Node 模组默认关闭；`Folia-CE` 靠 APK 内 Node 运行时另做一套 |

### 5.6 iOS

- **没有任何官方或社区 iOS 实现。** `Folia-CE` 和 `whycfawa` 都只做 Android。
- iOS 上唯一路径是 Safari 的 PWA，因此继承 PWA 的全部限制，且额外包括：无法侧载、后台播放受系统策略约束、存储配额受限、无本地目录、旧系统无 WebGPU。
- 想在 App Store 上架，等于重写 + 面对第三方音乐内容的分发政策风险，官方和社区都没走这条路。

---

## 六、代码层面：哪些地基已经好了，哪些要动

### 已经具备的（好消息）

1. **渲染层与 Electron 解耦**：`window.electron` 全程按可选处理，`src/utils/platform.ts` 集中做平台判定，各服务在 `window.electron` 缺失时返回安全默认值（HiFi README 原文：「网页版没有 `window.electron.hifi`，本目录的每个方法都回安全的默认值，不抛错」）。
2. **MediaSession 已实现**：`src/hooks/useMediaSessionBridge.ts:62` 起，浏览器里有 `navigator.mediaSession` 就挂 action handler。手机通知栏/锁屏基础控制不用重写。
3. **音源模组有三层**：`sources/<id>/core/`（协议与归一化）、`client/`（渲染端注册）、`main/`（主进程入口）。`src/services/onlineMusic/web/*.ts` 已经示范了「网页版注入 HTTP 传输复用 core」的做法（网易云、酷狗、QQ 三家）。手机端如果要做音源，最省事的路径是复用 `core/`，换一个传输实现。
4. **PWA 已配好**：manifest、standalone、自动更新、预缓存、封面 OPFS 路由（`public/folia-cover-sw.js`）都在。

### 必须动的（坏消息）

1. **本地乐库**：`localLibraryAvailability.ts` 的判定是三端共用的。要在手机可用，得新增一条「原生壳」分支，把目录访问换成 SAF/MediaStore，并把 `localMusicService.ts` 里基于 `FileSystemDirectoryHandle` 的遍历抽成接口。这是 PWA 路线无解、原生壳路线必做的一块。
2. **音源取数通道**：桌面走 `folium.rpc` → 主进程本地 HTTP 服务。手机要么自建后端（PWA/轻壳），要么写原生桥（重壳）。`sources/netease/main/` 里那套 worker + 本地服务不能直接搬。
3. **能力声明要显式化**：现在很多地方是「`window.electron` 不在就静默降级」，手机上会表现为「设置项还在但点了没反应」。`Folia-CE` 的做法值得抄——**不支持就在界面上直接说不支持，不返回空列表假装没有**。建议引入一个 `capabilities` 模块，按宿主（electron / web / android / ios）给出能力表，UI 统一读它。
4. **桌面专属入口要藏起来**：模组、壁纸、HiFi、遥控窗、OBS、Stage、Discord、透明导出、自动更新这些设置页/命令，在手机宿主下应从命令面板和设置搜索里消失（项目已有「按平台决定是否列出某行」的先例，见 `runsOnWindows()` 的用法）。

---

## 七、如果要做，建议的顺序

**第一步：先做「能用的 PWA」，不要碰原生。**
补移动端布局（竖屏单列、安全区、触摸手势替代 hover/右键）、Wake Lock、MediaSession 封面与进度、把桌面专属入口按能力表隐藏、文档写清「需要自建后端」。这一步能覆盖「我在手机上想听歌+看歌词」的主场景，成本最低，也不产生维护分支。

**第二步：再评估是否需要原生壳。**
判断标准很明确：**用户是否需要在手机上听本地音乐**。如果需要，PWA 直接出局（`showDirectoryPicker` 不可用），必须上 Capacitor + SAF；如果不需要（只听在线 + Navidrome），PWA 就够。
若上壳，直接 fork `whycfawa/folia-android` 而不是从官方归档示范起步——后者停在 0.6.7，前端已经落后两个版本。

**第三步：只有「要模组 / 要六家桌面音源 / 要完全离线可用」才考虑 Node-in-APK。**
参照 `Folia-CE/folia-sonnet`，但要接受 196MB 包体、Java+Node 双栈维护、每次上游升级都要重新移植。以本仓库的更新频率（几乎每天有提交），这条路的长期成本被大多数人低估。

**不建议做的**：为手机端重写歌词渲染引擎；为手机端复刻桌面壁纸/遥控窗/HiFi；试图在 Android 上让汽水音乐跑起来（签名组件是 Windows 原生模块，没有等效实现）。

---

## 八、风险提示

- **版权与分发**：三家国内平台的取数方式本身处在灰色地带。桌面版是「用户自己跑」，一旦做成可分发 APK 并公开下载，性质和风险都变了。Google Play 对这类内容的审核很严，两个社区仓库都没上架。
- **账号安全**：`Folia-CE` 的原生桥把 cookie 存在 Android Keystore 加密的存储里，这是正确做法。自建后端方案则意味着用户的 cookie 会经过你的服务器，必须在文档里讲清楚，并且不要记录。
- **维护窗口**：上游几乎每天提交，音源协议随时可能变。任何手机分支都会持续落后，除非有人专职跟版。官方示范仓库归档就是前车之鉴。
- **本报告的时效性**：star/fork/发版数据是 2026-11-29 的快照；`Folia-CE` 有 130 个 open issue，说明重型路线的坑不少，评估时不要只看 README 的功能列表。

---

## 附录：证据索引

| 结论 | 证据位置 |
| --- | --- |
| 官方移动端只有 PWA / 社区版 / 自行打包三条路 | `README.md:167-176` |
| 模组系统仅桌面版 | `README.md`「模组系统（Folium 2）」一节；`mods/README.md` |
| 本地乐库的浏览器硬门槛 | `src/services/localLibraryAvailability.ts:9-25` |
| 浏览器版智能动感 CPU 兜底永久不可用 | `src/services/analysis/beatThis.ts:465`、`:502` |
| MediaSession 已实现 | `src/hooks/useMediaSessionBridge.ts:62` |
| HiFi 是 mpv 子进程 + 来源桥 | `src/services/hifi/README.md` |
| 壁纸是 Windows/macOS 注入 | `electron/wallpaper/windowsWallpaperController.cjs`、`macWallpaperController.cjs` |
| Lyric API / Stage 是 127.0.0.1 服务 | `electron/lyricApi.cjs:155`、`electron/stageApi.cjs:2341` |
| 六家音源标注「仅桌面端」 | `sources/{bodian,qishui,spotify,ytm,fnmusic,lxmusic}/README.md` 首行 |
| Apple Music 是原生 companion | `sources/appleMusic/README.md`（WebView2 / WKWebView 宿主） |
| Web 版音源复用 core 的先例 | `src/services/onlineMusic/web/{netease,kugou,qq}.ts`；`src/services/onlineMusic/README.md:50-52` |
| PWA 配置 | `vite.config.ts:285-337` |
| 桌面能力全清单 | `electron/preload.cjs`（563 行，逐个 IPC） |
