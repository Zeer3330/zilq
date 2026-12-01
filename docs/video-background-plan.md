# 视频背景（B 站 MV）内置化计划

把社区模组 `bili-mv-window`（v1.9.3 本地 fork）的功能复刻成宿主功能，作为软件自己管控的「视频背景」，
在设置区配置参数，并移除模组。按「行为复刻 + 代码重写」实现：理解原模组的算法与接口，宿主侧用
TypeScript / React 重写，不逐行搬运。原模组作者 junxiang255，界面上署名来源。

## 为什么不能只是「把模组目录拷进随包目录」

模组的四个界面层（小窗、背景、登录、挑片）是命令式 DOM，配置值一部分在模组参数里、一部分在 localStorage，
总开关还要靠 CustomEvent 与宿主来回同步。内置后这些都在宿主内，直接读 store，事件桥可以删掉。

## 目录与模块

一个功能的代码放在一起（`AGENTS.md`「目录」）。

### 主进程 `electron/videoBackground/`

| 文件 | 职责 | 纯不纯 |
| --- | --- | --- |
| `biliSign.cjs` | WBI 置换表、`getMixinKey`、`signQuery` | 纯（wts 可注入） |
| `biliMatch.cjs` | `normalize` / `parseDuration` / `scoreCandidate` / `rankCandidates` / 候选 DTO | 纯 |
| `biliTrack.cjs` | `pickVideoTrack`：AVC → AV1 → HEVC，同编码器取不超过上限的最高档 | 纯 |
| `biliHttp.cjs` | GET、JSON、UA/Referer、超时、Range 透传下载 | 网络 |
| `biliClient.cjs` | 会话（buvid3 + wbi 密钥 + 登录态）、搜索、`view`、`playurl`（DASH 优先，durl 兜底） | 网络 |
| `biliCache.cjs` | 缓存目录解析、索引、统计、淘汰、下载、单条删除 | fs |
| `biliProxy.cjs` | 本地流代理：token → 远端的 302/Range 透传，补 Referer/UA | 网络 + http server |
| `biliCredential.cjs` | B 站 cookie 的加密存取（`safeStorage`），不可用时不落盘 | fs |
| `biliLogin.cjs` | 二维码申请/轮询、Set-Cookie 解析、登录态确认 | 网络 |
| `index.cjs` | 组装 + IPC 处理函数表（由 `main.cjs` 用 `firstParty` 包装注册） | — |

### 渲染 `src/videoBackground/`

| 文件 | 职责 |
| --- | --- |
| `videoBackgroundSettings.ts` | 设置键、类型、默认值、档位表（清晰度/大小/填充/缓存位置） |
| `videoBackgroundStore.ts` | zustand：设置值 + 运行时快照（当前 MV、缓存统计、登录态） |
| `useVideoBackground.ts` | 跟随播放：切歌 → 解析、暂停/继续同步、偏移与模糊下发、切歌取消 |
| `VideoBackgroundLayer.tsx` | 播放页背景层（`<video>` + 模糊 + 填充 + 可选隐藏歌词） |
| `FloatingVideoWindow.tsx` | 可拖动小窗（位置/尺寸记忆、点击穿透不做） |
| `MvCandidatePicker.tsx` | 候选挑片（匹配度排序、自由搜索、按歌记忆） |
| `MvLoginPanel.tsx` | 扫码登录（二维码、状态轮询，cookie 不进日志） |

设置页：`src/components/modal/settings/pages/VideoBackgroundPage.tsx`（用 `settings/kit/` 的控件，i18n 四语言）。

## IPC 契约（全部 `first-party`，登记 D605）

| 通道 | 入参 | 出参 |
| --- | --- | --- |
| `video-background-resolve` | `{ title, artist, durationMs, quality, ignoreCase, cacheSpec }` | `{ ok, video: { url, bvid, title, author, cover, fromCache } \| null, error? }` |
| `video-background-search` | `{ keyword, title, artist, durationMs, ignoreCase }` | `{ ok, candidates: MvCandidate[] }` |
| `video-background-account` | — | `{ loggedIn, uname, vip, hasCookie }` |
| `video-background-qr` | — | `{ ok, key, url }` |
| `video-background-qr-poll` | `{ key }` | `{ state: 'waiting' \| 'scanned' \| 'confirmed' \| 'expired' \| 'error', cookie? }` |
| `video-background-save-cookie` | `{ cookie }` | `{ ok, account }` |
| `video-background-logout` | — | `{ ok }` |
| `video-background-cache-stats` | `{ cacheSpec }` | `{ ok, count, bytes, dir, items? }` |
| `video-background-cache-clear` | `{ cacheSpec }` | `{ ok, removed, ...stats }` |
| `video-background-cache-remove` | `{ bvid?, title?, artist?, cacheSpec }` | `{ ok, ...stats }` |
| `video-background-cache-video` | `{ bvid, title, artist, cacheLimitMb, cacheSpec }` | `{ ok, cached, ...stats }` |

流地址一律是 `http://127.0.0.1:<port>/v/<token>`，token 由主进程登记，2 小时过期；renderer 拿不到 B 站直链，
也不带 Referer 的能力。本地缓存走 `/local/<token>`。

## 设置项（`VideoBackgroundPage.tsx`）

启用（进 K 歌自动开、退出还原）、播放形态（背景 / 小窗 / 两者）、显示歌词、窗口大小、不透明度、跟随播放、
画面模糊、音画偏移、清晰度上限、匹配忽略大小写、画面填充、隐藏标题条、
缓存：模式（关 / 只存手选 / 自动存最佳）、优先本地、占用上限、存放位置、自定义路径、当前统计与清理、
账号：登录态、扫码、退出登录、凭据说明。

## 存储与登记

- 设置键前缀 `folia_video_background_`，新键登记 `dev/dedicatus/storageKeys.mjs`（D507）。
- 外观类（模糊、填充、不透明度、隐藏标题、位置）登记 `dev/dedicatus/appearanceDestinations.mjs`（D511），
  进 `visualConfigTransfer.ts` / `appearanceCodec.ts` 的导入导出。
- 旧值迁移：读一次 `mv_background_enabled` 与模组参数字段（`electron-store` 的 mod params），写进新键后标记已迁移。
- 命令面板：`视频背景：开/关`、`换一个视频`、`重新搜索`、`记住这首的选择`、`清空当前记忆`、`扫码登录 B 站`、
  `清空视频缓存`。

## 与现有代码的关系

- `src/stores/useMvBackgroundSettingsStore.ts` 里的 CustomEvent 桥整体删除，换成 `videoBackgroundStore`；
  K 歌抽屉 `src/karaoke/MvBackgroundPanel.tsx` 改成读写同一个 store，`mvBackgroundPanelTab.ts` 一起删掉
  （内置后没有模组页签可跳）。
- `mods/bili-mv-window/` 整目录删除，`build/bundled-mods/` 里也没有它，不需要额外处理。
- 播放页背景：挂到 `src/components/visualizer/backgrounds/registry` 之外的宿主层（内置功能不是模组，
  不占背景类型的位），由播放页直接渲染，避免与用户的背景类型选择打架。

## 批次

1. **P1 主进程能力层**：签名、匹配、挑流、会话/搜索/取流、缓存、代理、登录 + 单测。不动 UI。
2. **P2 背景与设置页**：store、跟随播放、背景层、设置页、i18n、旧值迁移。
3. **P3 小窗与挑片**：小窗（拖动/尺寸/位置记忆）、候选面板、自由搜索、按歌记忆。
4. **P4 收尾**：K 歌抽屉直连 store、删事件桥与模组目录、命令面板、D507/D511/D605 登记、`npm run dedicatus`、
   `npm run typecheck`、定向单测，功能收尾派独立子代理审查。

每批结束跑 `npm run typecheck` + 相关单测；审查只在功能收尾做一次（`development-workflow`）。

## 与源码的差异（有意为之）

- 「关歌词只看画面」不再切 visualizer 模式（原模组靠它，副作用是整个应用停在空模式），改成宿主歌词开关。
- 代理端口由主进程分配并复用一个 server，不再由模组自己起。
- 缓存目录默认 `userData/video-background`，用户可选系统「视频/下载/音乐」或自定义绝对路径。
- 不保留「嵌入 iframe 兜底」之外的第二套静音保险策略：只取 DASH 视频轨，本身没有音轨；durl 兜底时才强制静音。
