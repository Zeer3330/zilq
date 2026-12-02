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

## 当前状态（2026-12-02）

- 能构建、能安装、能打开：页面正常渲染，四个音源都注册上了。
- **还没有 `window.electron`**：渲染层走自己的 Web 降级路径（界面在，但取数要 `VITE_*_API_BASE`、没有本地库/下载/洛雪）。
- 下一步是 RPC 垫片 + node 服务，让渲染层拿回主进程那 245 个方法（`shared/hostApi.json`）。
