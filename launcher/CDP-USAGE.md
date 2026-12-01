# 通过 CDP 控制调试模式的 Folia

桌面启动器（`launcher/Folia.exe`）以 dev 模式启动 Folia，并给 Electron 加了固定调试端口 **9223**。
应用启动后，AI 或脚本可随时通过 CDP 连接这个正在运行的窗口，读取状态、执行 JS、模拟操作。

## 前置

Folia 正在运行（双击桌面 `Folia.lnk` 或直接跑启动器），且 9223 端口在监听：

```bash
netstat -ano | findstr :9223
```

## 工具

`launcher/cdp.mjs`（纯 Node，无依赖）。所有命令在仓库根目录 `F:/Program/Folia` 下执行：

```bash
# 列出可调试的 target（页面 / DevTools / worker）
node launcher/cdp.mjs list

# 在 Folia 页面求值（Promise 自动 await，结果按 JSON 打印）
node launcher/cdp.mjs eval "document.title"
node launcher/cdp.mjs eval "window.electron.mods.getSourceStates().then(s=>s.states)"

# 动态 import 读渲染层模块的内部状态
node launcher/cdp.mjs eval "import('/src/services/onlineMusic/providerRegistry.ts').then(m=>m.listOnlineMusicProviders().map(p=>p.id))"

# 返回完整 CDP 结果（含异常详情）
node launcher/cdp.mjs raw "表达式"

# 对指定 webSocketDebuggerUrl 求值（如 DevTools 窗口）
node launcher/cdp.mjs --devtools eval "表达式"
node launcher/cdp.mjs ws "ws://127.0.0.1:9223/devtools/page/..." "表达式"

# 截图：给选择器就裁它周围 24px、2 倍像素；不给就整屏。第二个参数是输出路径
node launcher/cdp.mjs shot "[data-testid=online-provider-switcher]" launcher/shot.png
node launcher/cdp.mjs shot "" launcher/shot-full.png
```

默认选中 url 含 `localhost:3000` 的页面 target；端口可用 `FOLIA_CDP_PORT` 环境变量覆盖。

## AI 在自己的回合里怎么用

1. 先 `node launcher/cdp.mjs list` 确认 Folia 页面 target 在。
2. 用 `eval` 读状态或调用页面里暴露的接口（`window.electron.*` 是 preload 暴露的 IPC）。
3. 需要模拟点击/输入时，用 `eval` 执行 DOM 操作或 dispatchEvent；复杂交互可换 Playwright 连 CDP。

注意：CDP 求值在渲染进程上下文，能访问 `window` 和动态 import 源码模块；主进程模块（store、aiCredentials 等模块级变量）拿不到，那些要走 `window.electron.*` IPC 或看主进程日志（`launcher/launcher.log`）。

## 端口与冲突

- 端口固定 9223，被占用时启动会失败（换端口需改 `launcher/src/Program.cs` 的 `cdpPort` 并重编译）。
- 关闭 Folia 窗口后，9223 端口随之释放；concurrently -k 会清理 Vite / sources 构建进程。
