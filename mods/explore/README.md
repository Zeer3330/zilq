# 平台探索台（explore）

Folia 的 Folium 模组：在首页挂一个自绘的整页「探索台」，用来替代原先前端里的平台探索页。

当前是**骨架**：只有页面结构（平台栏 / 二级页签 / 占位卡片）和一条打开页面的命令，不发任何网络请求。

## 怎么看到它

1. 在仓库根目录用 Node 24 启动开发模式：

   ```
   npm run dev:electron
   ```

   Windows 下可以直接用仓库根目录的 `dev-node24.cmd`，它会把 `F:\Program\tools\node-v24.22.3-win-x64` 放进 PATH 再启动。

2. 应用起来后在「设置 → 模组」里启用 **平台探索台**（未签名的模组会显示「未验证」，需要打开「社区模组」开关）。

3. 首页导航里会多一个「探索台」页签；也可以在命令面板（Ctrl+K）里运行「打开探索台」。

这个模组放在仓库的 `mods/` 目录里，属于开发版目录：改完文件不需要重新确认，刷新模组即可看到变化。

## 下一步要接的东西

| 要做的事 | 用哪个接口 | 备注 |
| --- | --- | --- |
| 调平台网关（推荐 / 排行榜 / 乐库 / 搜索） | `folium.net.fetch` | 需要在 `mod.json` 的 `permissions` 里加 `net.fetch`；经主进程代发，不受 CORS 限制，只允许 http(s) |
| 保存各平台登录凭据 | 模组自己的 storage（`api.storage.paths`） | 宿主不会把登录态交给模组，`folium.account` 只给昵称、头像和 `accountKey` |
| 点歌 / 入队 / 取播放地址 | `folium.omni.resolveSongs` + `folium.playback.playSong` | `playback.*` 需要 `playback.control` 权限 |
| 自建音源（把探索页的站点做成一个音源） | `folium.sources.register` + `mod.json` 的 `sources` | 见 `dev/folium/sample-source-full` |

## 边界

- 模组只能挂在首页页签下，没有第二个顶级页面入口。
- `folium.internals`（React / zustand）没有任何兼容承诺，能不碰就不碰；页面用原生 DOM 写。
- 模组以可信代码运行，用户自己的凭据落在本地，别把明文凭据写进日志或 `description`。
