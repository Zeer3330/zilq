# 移动端探针（libnode / WebView）

方案见 `docs/mobile-porting-fork.md`。这里只做一件事：**把那条路上三个不确定的点各测一遍，给出是或否。**

| 实验 | 要回答的问题 | 在哪跑 | 现在的结果 |
| --- | --- | --- | --- |
| 一 · Node 能力 | 手机的 Node 能不能撑起 `sources/*/main`（worker_threads、本机端口、crypto、deps 归档） | 任意 Node：本机 / Termux / APK 里的 libnode | 本机 Node 22 全过；**deps 归档必须解包**（见下） |
| 二 · 后台播放 | 前台服务托着时，WebView 里的 AudioContext 还推不推进 | 真机（Android） | 待测 |
| 三 · 洛雪沙箱 | 隐藏 WebView + `shouldInterceptRequest` 能不能替掉 Electron 的隐藏窗口 + `intercept` | 真机（Android） | 待测 |

桌面基线的结论（2026-12-01，Windows 11 / Node 22.23.4）已经写在 `node/report-win32-x64-v22_23_4.json`。

## 目录

```
dev/mobile-probe/
├── node/
│   ├── probe-core.mjs        通用能力探针，输出 JSON + 表格
│   ├── probe-ipc-surface.mjs 统计 preload 暴露的接口与 src 引用，产出手机端重做清单
│   ├── probe-deps.mjs        实验一里最硬的一段：deps.*.asar 的两条路 + 真起网易云 worker
│   └── report-*.json         跑出来的报告（带平台与 Node 版本）
├── web/
│   ├── audio-probe.html      实验二：真实音频元素 + createMediaElementSource + 双时钟
│   └── sandbox-probe.html    实验三：srcdoc 沙箱 + CSP + eval + DecompressionStream + 原生拦截
└── checkToolchain.mjs        检查 JDK / SDK / Gradle 是否齐（npm run probe:android）
```

Android 壳在 2026-12-02 升级成了 `mobile/`；上面两个探针页面仍留在 `web/`，由 `mobile/app/build.gradle.kts`
把该目录加成额外的 assets 源，所以桌面浏览器、Electron 与 APK 用的是同一份。

## 已经确定的结论

**1. deps 归档必须解包，不能指望 asar 补丁。**

`dev/sources/bundle.mjs` 里 `depsRequire` 是 `createRequire(join(__dirname, 'deps.<指纹>.asar', 'node_modules', '_'))`——这条在 Electron 里成立，因为 Electron 给 `fs` 打了 asar 补丁。普通 Node 上实测：

- `fs.readFileSync('x.asar/package.json')` → `ENOENT`
- `createRequire('x.asar/node_modules/_').resolve(...)` → **解析到了仓库根的 `node_modules`**（"看起来成功"的假象；装进 APK 后没有仓库根，必然 `MODULE_NOT_FOUND`）

反过来，`@electron/asar` 解包 49MB 用 4.3 秒、解完 `require` 包正常、`worker.cjs` 0.8 秒拉起、`/login/status` 返回 200。所以手机侧的安装/首启只要多做一步「把归档解到私有目录」，`sources/netease/main` 一行不用改。酷狗、QQ、音频缓存同理。

**2. `worker_threads` 与 `SHARE_ENV` 是硬依赖，但不是难点。**

网易云整套后端在工作线程里，`neteaseApiHost.cjs` 还依赖 `SHARE_ENV`（主线程读得到 worker 改的 env）。本机 Node 通过；libnode 侧要实测（见实验一跑法 B）。

**3. 子进程在桌面上有、手机上预期没有。**

探针把「能不能起子进程」单独列了出来，就是为了让 `ffmpeg` 那类能力在手机上显式变成"不支持"，而不是点了没反应。

## 怎么跑

### 实验一 A：本机（马上能跑）

```bash
npm run probe:node                      # 能力矩阵 + JSON 报告
npm run probe:deps                      # deps 归档两条路 + 真起网易云 worker（约 10 秒）
npm run probe:web                       # 用本机 Electron（Chromium）跑两个网页探针
npm run probe:surface                   # 生成"渲染层↔宿主"接口面清单（docs/mobile-host-surface.md）
```

`probe:deps` 会真的解包 49MB 到临时目录、启动 worker、请求一次 `/login/status`，跑完删掉。加 `--keep` 保留解包结果。

### 实验二 / 三 的 Web 层（不用真机）

`npm run probe:web` 用本机 Electron 打开 `web/` 下两个页面并读回报告。它验的是**与 Android 无关的那一半**：

- 沙箱页在 Chromium 里跑通 `eval`（混淆脚本）→ `fetch` → `DecompressionStream` 解 gzip，且沙箱内没有 `window.electron`、没有宿主 cookie；
- 音频页能建起 `Audio element → createMediaElementSource → gain → destination` 这条通路并出声。

**不覆盖**：`shouldInterceptRequest` 的原生拦截（桌面没有等价物）、切后台后的时钟行为（桌面窗口不会像 Android 那样被掐）。这两项只能真机。

### 实验一 B：手机上（Termux）

`probe-core.mjs` 只有一个文件、只用标准库，不需要仓库也不需要依赖。

**把文件送到手机**（同一 WiFi，最简单）：

```bash
npm run probe:serve
# 输出会给出类似 http://192.168.2.51:8787/probe-core.mjs
```

手机上装好 Termux，依次执行（地址照 `probe:serve` 打印的填）：

```bash
pkg update && pkg install -y nodejs
curl -O http://<电脑局域网地址>:8787/probe-core.mjs
node probe-core.mjs
```

想一次把结果贴回来：

```bash
node probe-core.mjs --compact
```

没有同一 WiFi 时：USB 连上后 `adb push dev/mobile-probe/node/probe-core.mjs /sdcard/Download/`，再在 Termux 里 `termux-setup-storage` 后 `cp /sdcard/Download/probe-core.mjs ~`。

**手机上会跳过的**：`asar-raw`。仓库和 `dist-mods/` 不在手机上，这项直接记 `SKIP`（不算失败）。真要测，把 49MB 的 `deps.*.asar` 也拷过去，用 `node probe-core.mjs --asar /path/to/deps.xxxx.asar`。

**读结果时注意两点**：

- `child_process` 在 Termux 里可能通过，但这**不能**推广到 APK：Android 10+ 对应用数据目录的执行有 W^X 限制，Termux 能 fork 是因为它的运行环境不同。这一项在 APK 里要单独验。
- Termux 的 Node 是「Android 上的标准 Node 构建」，不是 libnode 嵌入。`worker_threads` / 本机端口 / crypto / fs 这些答案是通用的，但 `process.versions` 与 JNI 侧行为仍要等真正嵌入后确认。

### 实验二 / 三 的 Web 层（不用真机）

`npm run probe:web` 用本机 Electron 打开 `web/` 下两个页面并读回报告。它验的是**与 Android 无关的那一半**：

- 沙箱页在 Chromium 里跑通 `eval`（混淆脚本）→ `fetch` → `DecompressionStream` 解 gzip，且沙箱内没有 `window.electron`、没有宿主 cookie；
- 音频页能建起 `Audio element → createMediaElementSource → gain → destination` 这条通路并出声。

**不覆盖**：`shouldInterceptRequest` 的原生拦截（桌面没有等价物）、切后台后的时钟行为（桌面窗口不会像 Android 那样被掐）。这两项只能真机。

### 实验二 / 三：真机

```bash
cd dev/mobile-probe/android
# 用 Android Studio 打开，或本机有 gradle 时：
gradle wrapper && ./gradlew installDebug
```

装好后：

1. 点「① 后台播放探针」→「开始播放」→ 按 Home → 锁屏 → 等 60 秒 → 回到页面读结论（页面每 5 秒自己判一次）。
2. 点「② 洛雪沙箱（原生拦截）」→「跑一遍」，四行都应该是 PASS。
3. 点「② 洛雪沙箱（本地字节）」对照：这条不依赖原生拦截，用来区分「是拦截没接住」还是「eval / 解压本身不行」。

随时读报告：

```bash
adb logcat -s FoliaProbe
```

## 判定标准

| 实验 | 通过 | 不通过意味着 |
| --- | --- | --- |
| 一 · 能力 | `probe-core` 无阻断项；`probe-deps` 的解包路径 `require` 成功且 worker 起得来 | 手机侧要重写取数层，或退回「三家搬到服务器」的路线 A |
| 二 · 后台播放 | 锁屏 60 秒后，`media` / `ctx` 两个时钟与墙钟的差 < 1.5 秒，报告 `verdict: clean` | 后台播放必须上原生 Media3，无缝换档与分轨要在原生重做 |
| 三 · 洛雪沙箱 | 拦截模式下四项全 PASS | 洛雪脚本要么放弃，要么改成在 Node 侧用 `vm` 跑（隔离模型要重做） |

## 还没验证的

- **Kotlin 侧未编译**：这台机器没有 Android SDK / JDK，上面的 `android/` 是按正确 API 写的骨架，第一次编译可能有小的签名或依赖问题。页面逻辑已经用 `probe:web` 在本机 Electron 里跑通。
- **libnode 接入**：没有可用的预编译 AAR。Folia-CE 那套是自编 libnode + JNI；`nodejs-mobile` 现成的 AAR 停在 Node 18，可能跑不动 `engines: >=24` 的三家包。这一步要等实验一 B 的结果再决定。
- **实验二的机型差异**：ColorOS / MIUI / HyperOS 的省电策略各不相同，一台通过不等于全通过，至少要在"一个国产 ROM + 一个原生/类原生 ROM"上各跑一次。
