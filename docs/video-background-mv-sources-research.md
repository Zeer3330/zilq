# 视频背景多源扩展可行性分析：酷狗 / 网易云 / QQ 音乐的 MV 与视频

- 日期：2026-11-30
- 范围：内置「视频背景」（B 站 MV）功能的原理拆解，以及把它扩展到酷狗音乐、网易云音乐、QQ 音乐三家取 MV/视频背景资源的可行性。
- 结论先行：**可行，且难度主要在架构缝合，不在接口破解。** 三家的 MV 搜索、详情、播放地址接口都已经躺在应用内置的 API 栈里（网易云本地 NCM API、`kugoumusicapi`、`@yakult-green-tea/qq-music-api`），大部分是现成模块/路由，接上即用。比 B 站路径还多两个天然优势：① 官方曲库数据结构化，匹配比 B 站 UGC 干净得多；② 歌曲→MV 有官方映射，正在放的歌来自该平台时可以**零模糊直查**。

---

## 1. 现状解析：内置视频背景的原理

### 1.1 它是什么

社区模组 `bili-mv-window` 内置化后的宿主功能（设计文档 `docs/video-background-plan.md`）：每首歌自动在 B 站搜一个最像 MV 的投稿，静音铺在播放页背景（或小窗/两者），跟随播放器切歌、暂停、进度对齐。挑片（手动换源）、本地缓存、扫码登录 B 站都在里面。

### 1.2 模块分层

**主进程 `electron/videoBackground/`（能力层）**

| 文件 | 职责 | 要点 |
| --- | --- | --- |
| `biliSign.cjs` | WBI 签名 | `getMixinKey` / `signQuery`，搜索接口的参数签名 |
| `biliMatch.cjs` | 候选打分排序 | 纯函数。歌名命中 +62、UP 主命中 +34、标题带歌手 +18；噪声词（翻唱/伴奏/鬼畜…）−55、MV/官方/1080 +14；时长差 <10s +22、>240s −14；播放量 log 加成 |
| `biliTrack.cjs` | 挑流 | DASH 视频轨：AVC → AV1 → HEVC，同编码取不超过画质上限的最高档 |
| `biliHttp.cjs` | HTTP 工具 | 写死 B 站 UA/Referer；Range 透传；下载落盘 |
| `biliClient.cjs` | B 站接口客户端 | 会话（buvid3 指纹 + wbi 密钥 + 登录态，缓存 30 分钟）、搜索（`wbi/search/type`，-412 风控自动换会话重试）、`view` 拿 cid、`playurl`（DASH 优先，durl 兜底） |
| `biliCache.cjs` | 本地视频缓存 | 目录解析、索引、按上限淘汰、按 bvid/标题歌手查删 |
| `biliProxy.cjs` | 本地流代理 | 只听 127.0.0.1；`/v/<token>` 透传远端（补 Referer/UA/Range），`/l/<token>` 发本地文件；token 2 小时过期 |
| `biliCredential.cjs` | 凭据 | B 站 cookie 用 `safeStorage` 加密落盘，不可用不落盘 |
| `biliLogin.cjs` | 扫码登录 | 二维码申请/轮询、Set-Cookie 解析 |
| `index.cjs` | 组装 + IPC 表 | `resolveMv` 编排全流程；`main.cjs` 用 `firstParty` 包装注册 11 个通道 |

**渲染 `src/videoBackground/`（界面与状态）**

| 文件 | 职责 |
| --- | --- |
| `videoBackgroundSettings.ts` | 设置键（`folia_video_background_*`，D507）、档位表（画质 `4k/1080p60/1080p/720p/480p`、大小、填充、缓存位置） |
| `videoBackgroundStore.ts` | zustand 唯一状态源：设置 + 运行时 `MvStatus` + 候选 + 按歌 pinned + B 站账号态 |
| `useVideoBackgroundSync.ts` | 跟播：切歌 500ms 防抖后 `resolveForSong`，连点只解析最后一首 |
| `MvBackgroundLayer.tsx` | 播放页背景层：`<video>` + 模糊 + 不透明度 + 填充 |
| `FloatingVideoWindow.tsx` | 可拖动小窗 |
| `MvCandidatePicker.tsx` | 挑片面板（候选列表、自由搜索、按歌记忆） |
| `MvLoginPanel.tsx` | 扫码登录面板 |

挂载点：`AppShell.tsx` / `VisualizerBackdrop.tsx`（宿主层，不占背景类型 registry 的位）。

### 1.3 数据流（一次解析）

```
切歌 (usePlaybackStore.selectDisplaySong)
  → 500ms 防抖 (useVideoBackgroundSync)
  → store.resolveForSong(song)：songKey 去重 / pinned BV 优先
  → IPC video-background-resolve {title, artist, durationMs, quality, cacheSpec, bvid?}
      主进程 index.cjs resolveMv：
        1) preferLocal 时先查本地缓存（按标题歌手或 bvid）
        2) 搜索："歌名 歌手" → 无结果退化只搜"歌名"
        3) 只留 nameHit（歌名真的命中）的候选，防风控脏结果
        4) 时长差 >90s 的排后，取前 5 逐个试
        5) 每个候选：view 拿 cid → playurl 挑 DASH 纯视频轨（无音轨）
           （拿不到退 durl 整段 mp4 → muted=true，播放静音）
        6) cacheMode='best' 且是第一名 → 下载落盘
        7) 远端地址换成本地代理 http://127.0.0.1:<port>/v/<token> 返回
  → store 置 status=ready，MvBackgroundLayer 把 url 放进 <video>（静音、循环、跟播同步）
```

### 1.4 关键设计（扩展时要照顾的既有约束）

1. **远端直链不进渲染层。** 页面只拿 `127.0.0.1` 代理地址：一来页面带不了 Referer，二来地址会过期；token 过期（2h）重新解析即可。代理补 UA/Referer、透传 Range（`<video>` 拖进度条靠它）。
2. **静音策略分两档。** DASH 纯视频轨本身无音轨，不需要处理；durl 兜底（含音轨）时 `muted=true` 强制静音——背景永远不能跟宿主音乐抢声音。
3. **凭据纪律。** B 站 cookie 只在 `biliCredential` 一处写（safeStorage 加密），不进日志、不进设置值（D604）。
4. **匹配宁缺毋滥。** `nameHit` 为假的第一名宁可不出画面（显示「没找到」让用户手选），不能把不相干的视频铺上去。
5. **按歌记忆。** `folia_video_background_pinned`：songKey → bvid，手选过下次直用。
6. **登记义务。** 设置键 D507、IPC 通道 D605、外观类（模糊/填充/不透明度/位置）D511 不进外观导入导出（2026-11-30 内置化时定的 @note）。

---

## 2. 扩展目标

把「MV 来源」从只有 B 站，扩到可从**酷狗音乐、网易云音乐、QQ 音乐**取 MV（以及各自的视频内容）作为背景资源。目标形态：

- 自动跟播时按优先级/聚合策略从多源找最匹配的 MV；
- 挑片面板能看到（并切换）各源候选，带来源标识；
- 复用用户在 Folia 里已登录的音乐平台账号（VIP 画质），不另搞一套登录；
- B 站路径保留（UGC 兜底，官方 MV 没有时还能搜到饭制/现场）。

---

## 3. 三平台可行性

### 3.0 总述：接口都在自家 API 栈里

这是本报告最重要的发现。三家音乐平台的 MV 能力都已经作为应用内置依赖存在，不需要从零逆向：

| 平台 | 现成载体 | MV 相关能力 |
| --- | --- | --- |
| 网易云 | `@neteasecloudmusicapienhanced/api`（sources/netease 在 worker 里跑的本地 HTTP API） | `search`（`type=1004` MV、`type=1014` 视频）、`mv_url`、`mv_detail`、`artist_mv`、`simi_mv`、`ugc_mv_get`、`mv_first`/`top_mv`… |
| 酷狗 | `kugoumusicapi`（sources/kugou 经 `kugouApiBridge.cjs` 进程内调用） | `search`（`type=mv`）、`kmr_audio_mv`、`video_url`、`video_detail`、`video_privilege`、`artist_videos` |
| QQ 音乐 | `@yakult-green-tea/qq-music-api`（sources/qq 在主进程跑的本地 backend，路由已登记） | `/mv/list`、`/mv/detail`、`/mv/url`、`/song/mvs`、`/user/mvs`、`/singer/mvs` |

### 3.1 网易云音乐

- **搜索**：`search?keywords=…&type=1004`（MV）/ `type=1014`（UGC 视频）——`module/search.js` 源码明确列出 1004/1014。返回 `result.mvs`（id、name、artists、cover、duration(ms)、playCount），字段结构化、带毫秒时长，比 B 站的 `duration:"12:34"` 字符串好匹配得多。
- **播放地址**：`mv_url`（`/api/song/enhance/play/mv/url`，weapi 加密由本地 API 封装）→ `data.url` 为**渐进式 mp4 直链**（`vod.music.126.net`），`r` 参数选档（240/480/720/1080）。1080 及部分 VIP MV 需要登录 cookie——本地 API 已经在管匿名 token 与用户会话，带 cookie 请求即可。
- **详情**：`mv_detail`（`/api/v1/mv/detail`）→ 名称、歌手、封面、时长(ms)、`brs` 各档。
- **歌曲→MV 直连**：歌曲详情里有 `mv` 字段（mv id，0 为无）。正在放网易云的歌时可直接 `mv_url`，零搜索零模糊。
- **格式**：mp4 混流（含音轨）→ 走现有 `muted` 逻辑（同 durl 兜底路径）。无 HLS 问题。
- **风险**：URL 有有效期（数小时级），过期重解析（现有 token 2h 机制天然一致）；风控低于 B 站（无 WBI/风控换会话之忧）。

### 3.2 酷狗音乐

- **搜索**：`/search?keywords=…&type=mv`（`docs/ku-go-api-docs.md`「搜索」条目）。⚠️ 需要 cookie/`Set-cookie` 认证，否则 `error_code: 152`——`kugouApiBridge.cjs` 的 `invokeModule` 本来就把 `ensureCookies()` 会话注入每个模块，**登录态自动复用**，无需新登录 UI。
- **歌曲→MV 直连**：`/kmr/audio/mv?album_audio_id=…&fields=mkv,tags,h264,h265,authors`（`kmr_audio_mv.js`，POST `/kmr/v1/audio/mv`）——拿 album_audio_id/MixSongID 直查这首歌的 MV。播放中的酷狗歌曲天然带 id（`SongResult.kgHash` / MediaId）。
- **取流**：`/video/url?hash=…`（`video_url.js`：trackermv `cmd=123&ext=mp4`，Android 加签由模块处理）→ 多档 mp4 直链；`/video/detail?id=…` 换更高清 hash；`/video/privilege` 附加信息。
- **范围**：搜索 `type=mv` 含官方 MV、现场、饭制版（`/artist/videos` 还有 `tag=official/live/fan` 分类）——正好覆盖「MV 或视频」的诉求。
- **接入成本**：极低。`sources/kugou/core/kugouTransport.ts` 的 `KUGOU_OPERATIONS` + `ENDPOINTS` 与 `kugouApiBridge.cjs` 的 `OPERATION_MODULES` 各加几行（`video_url`/`video_detail`/`video_privilege`/`kmr_audio_mv`/`artist_videos`；`search` 已有，`type=mv` 透传即可）。
- **风险**：搜索必须带 cookie（已有会话解决）；URL 防盗链较弱（mp4 直链一般可裸取，代理补 UA 即可）；具体响应字段实现时按 `kugou-provider-alignment` 规矩对 `.env.local` 真服务核对，不猜。

### 3.3 QQ 音乐

- **路由已存在**：`@yakult-green-tea/qq-music-api` 的 `routes/manifest.js` 已登记 `GET /mv/list`、`/mv/detail`、`/mv/url`、`/song/mvs`（category: MV），qq 模组的本地 backend 启动即服务这些路径。`sources/qq/core/qqTransport.ts` 的 op 白名单加几条即可从渲染/主进程问到。
- **取流**（`services/mv/catalog.js` 里项目自己的实测注释，2026-10）：`MvUrlProxy.GetMvUrls { vids, request_type: 10003, guid }` → 每 vid `mp4[]`/`hls[]` 分档（`code`、`url[]`、`freeflow_url[]`）。匿名只有 mp4 低档 `code 0` 有链接、高档是 1000、**hls 全是 2050（拿不到）**；带 QQ 会话（`QQ_API_AUTH_SESSION_V1`，mod main 已加密保管）mp4 各档都可能有。后端当前**只交出有链接的 mp4**——意味着天然渐进 mp4，**不需要碰 HLS/MSE/hls.js**，这是格式上最省事的一家。
- **详情**：`VideoDataServer.get_video_info_batch` → vid、name、cover_pic、duration、singers、playcnt。
- **歌曲→MV 直连**：`/song/mvs`（`MvInfoProServer.GetSongRelatedMv { songid, songtype: 1 }`）。
- **风险**：匿名画质档低（登录复用会话后缓解）；vid 时效与 freeflow 链接失效（重解析兜底）。

### 3.4 三家对比

| | 网易云 | 酷狗 | QQ 音乐 | （对照）B 站 |
| --- | --- | --- | --- | --- |
| 搜索接口 | 本地 NCM API `search type=1004/1014` | `kugoumusicapi` `search type=mv`（需 cookie） | qq-music-api `/mv/list`、`/song/mvs` | `wbi/search/type`（WBI 签名 + 风控） |
| 播放地址 | `mv_url` → mp4 直链 | `video_url` → mp4 直链（hash 换档） | `/mv/url` → mp4 档位（hls 不可用） | `playurl` DASH 纯视频轨 / durl |
| 容器格式 | 渐进 mp4（混流） | 渐进 mp4（混流） | 渐进 mp4（混流） | DASH 视频轨（无音轨）/ mp4 |
| 背景静音 | 恒 muted | 恒 muted | 恒 muted | 轨无音轨 / durl 才 muted |
| 画质上限 | 1080（VIP/登录解锁高档） | 多档 hash（video_detail 换高清） | 匿名低档，登录后高档 | 1080/4K（大会员） |
| 歌曲→MV 直连 | ✅ 歌曲详情 `mv` 字段 | ✅ `/kmr/audio/mv` | ✅ `/song/mvs` | ❌ 只能搜索匹配 |
| 登录复用 | 本地 API 会话 | bridge 会话（token 注入） | `QQ_API_AUTH_SESSION_V1` | 本功能私有 cookie（safeStorage） |
| 匹配数据质量 | 结构化（名/艺人/ms 时长） | 结构化 | 结构化 | UGC 标题，靠打分 |
| 主要风险 | URL 时效、VIP 档 | 搜索要 cookie、字段待实测 | 匿名档位低 | 风控 -412、匹配噪声 |

---

## 4. 匹配策略升级：同源直连 + 聚合兜底

1. **同源直连（优先）**：正在播放的歌带有平台 id（`SongResult` 已有 `qqMid`、`kgHash`、MediaId 形如平台 id；`itemKind`/`isVideo` 还标了「这首歌本身就是 MV 音轨」）。来自该平台的歌直接查官方歌曲→MV 映射，**零模糊、零错配**，也不用把歌名发给第三方（隐私面更小）。
2. **关键词聚合搜索（兜底）**：本地文件、跨平台歌曲、该歌无官方 MV 时，按「歌名 歌手」搜各源 + B 站。`biliMatch.cjs` 的 `normalize`/`scoreCandidate` 是平台无关的（输入就是 `{title, author, duration, play}`），可直接复用；音乐平台候选字段干净，`nameHit` 命中率显著高于 B 站。噪声词表（NOISE/GOOD）可按官方 MV 库微调（官方库基本没有翻唱/鬼畜，GOOD 里的「官方/1080」加成意义下降）。
3. **多源候选合并**：挑片面板给候选打「来源」标签，分数跨源可比（同一体系打分）；`pinned` 记忆从 songKey→bvid 升级为 songKey→`<source>:<id>`。
4. **回退链**：同源直连取不到流 → 本源搜索 → 其它源按优先级 → B 站 UGC 兜底。现有 `MAX_TRIES=5` 的「顺着候选试」机制可推广为跨源的试取流循环。

---

## 5. 架构方案

### 5.1 约束回顾（AGENTS.md / 现有纪律）

- 平台的原始接口**只在** `sources/<id>/` 的 provider/transport/bridge 里碰；「宿主的 `src/services/onlineMusic/`、`electron/` 里不再给平台开目录」。
- 在线歌曲走 omni；omni 缺能力时的正道是「`src/types/onlineMusic.ts` + `omni.ts` + `src/mods/folium/sources/contract.ts` 公开契约 + 各平台实现，不另开旁路」（`online-song-omni-routing`）。
- 凭据只在登记过的入口写（D604）；新 IPC 通道登记 D605；新存储键登记 D507。
- `test/unit/onlineMusic/platformNamePlaces.ts` 核对「平台目录外提到平台名的次数」——宿主侧新开 `kugouMv.cjs` 之类的文件会撞这条。

### 5.2 方案 A（推荐）：主进程 MvProvider 抽象，平台实现留在各自模组内

把 `resolveMv` 编排里 B 站特有的部分抽成一个窄接口：

```ts
// 概念接口（名字/落点实现时定）
interface MvProvider {
    source: 'bili' | 'netease' | 'kugou' | 'qq';
    searchMv(keyword): Promise<MvCandidate[]>;          // 搜索
    findMvBySong?(song): Promise<MvCandidate | null>;   // 同源直连（可选）
    getPlayUrl(id, quality): Promise<{ url, muted, quality }>;  // 取流
}
```

- `electron/videoBackground/`：保留编排、匹配（`biliMatch` 去前缀改名 `mvMatch`）、缓存、代理、登录（B 站）；B 站能力收进 `providers/bili`（现 `bili*` 文件基本原地归位）。**解析编排继续留在主进程**，维持「直链不进渲染层」。
- 平台三家用**薄适配器**，平台原始请求放在各自 `sources/<id>/main/`（如 `kugouMv.cjs`、`qqMv.cjs`、`neteaseMv.cjs`），由模组 main 入口暴露给宿主：
  - 网易云 / QQ：其本地 backend 本就是 HTTP（端口由各自 main 管理），适配器就是对 `/mv/*`、`search?type=1004` 的封装，会话 cookie 由各 main 注入；
  - 酷狗：经 `kugouApiBridge` 的 op 机制（加 `video_url` 等 op），会话注入已有。
- 宿主↔模组 main 的调用缝：实现时在模组 main 的受信通道里加一个只读的 `mv_*` 入口（与现有 `request` op 同机制），videoBackground 按 source 查注册表调用。这是唯一需要新搭的「缝」，其余全是复用。

优点：守住模块边界与凭据纪律；复用各平台会话（VIP 画质）与风控处理；B 站路径改动最小。
代价：需要一条宿主到模组 main 的窄缝（一次性基建）。

### 5.3 方案 B（二期演进）：Folium 契约加标准能力 `video.mv@1`

`contract.ts` 的稳定规则是「只增不改」：加 `video.mv@1`（searchMv / mvBySong / mvPlayUrl），三平台在 provider 实现，omni 加入口。第三方模组（如 `bili-mv-cinema` 那类）也能供给 MV 源，挑片面板可混列。这是「正统」终态，但契约一旦发布要长期维护，建议先用方案 A 跑通体验、接口形态稳定后再升格进契约（或先以 `x.<mod id>.mv@1` 自定义能力试点，契约里已有此通道）。

### 5.4 方案 C（不推荐）：宿主里直接写 `kugouMv.cjs` / `qqMv.cjs`

看似最快，但把平台规则带进 `electron/`、绕开模组会话与 D604 登记、撞 `platformNamePlaces`，后续每家的接口变动都变成宿主的债。仅当 B 站式的「非音源平台」才走这条路（现状 bili* 即如此，合理）。

---

## 6. 通用化改造点清单

| 层 | 改动 |
| --- | --- |
| 匹配 | `biliMatch.cjs` 去平台化（输入泛化为 `{title, author, duration, play}`，已是）；候选 DTO 加 `source` |
| HTTP/代理 | `biliHttp` 的写死 Referer/UA → 按 provider 的 header 档案（B 站/网易云/酷狗/QQ 各一份）；`biliProxy.registerRemote(url, headers)` 透传对应防盗链头 |
| 缓存 | 键从 `bvid` 泛化为 `source:id`（索引与文件名）；`pinned` 值同理，**旧值（裸 BV…）按 `bili:` 前缀兼容读**（已发布键 `folia_video_background_pinned` 不改名） |
| IPC 契约 | `video-background-resolve/search` 加 `sources`/`prefer` 与候选 `source` 字段；B 站账号四通道收进 `video-background-account:<source>` 命名空间或保留现状（音乐平台复用模组登录，**不需要**新的扫码面板）；新通道登记 D605 |
| 设置 | 新键：来源开关与优先级（`folia_video_background_sources` 等，登记 D507）；画质档从 `4k/1080p60/1080p/720p/480p` 映射到各家（网易云 `r`、酷狗 hash 档、QQ mp4 code 档、B 站 qn）——建议设置语义改成「画质上限」，4k/1080p60 保留仅 B 站有效 |
| UI | 挑片面板候选加来源徽标；`MvStatus.bvid` → `videoId`+`source`（类型与 `MvCandidatePicker`/`FloatingVideoWindow` 跟改）；设置页加「MV 来源」小节（`settings/kit` 控件）；i18n 三份（en/zh-CN/in） |
| 测试 | `biliMatch` 单测扩多源夹具；缓存键迁移单测；`platformNamePlaces` 计数更新；`npm run typecheck` + 定向 vitest；功能收尾派独立子代理审查（`development-workflow`，动了平台接口不算简单修复） |

---

## 7. 风险与边界

1. **版权与 ToS**：三家 MV 版权归各自权利人。功能定位与现状一致——个人本地播放、只读、不下载分发、不上传。界面与 mod.json 式的隐私说明里写明「搜索会把歌名/歌手发给对应平台」（同源直连时不发）。不做绕过付费墙/破解 VIP 的事；高档画质只在用户自己登录态自然可用时可用。
2. **URL 时效**：三家直链都有时效（网易云数小时、QQ freeflow 更短）。现有「本地代理 + token 2h + 过期重解析」机制直接覆盖。
3. **风控/认证**：酷狗搜索无 cookie 直接 152（复用 bridge 会话解决）；网易云 weapi 由本地 API 封装；QQ 匿名档位低（登录复用）。全部复用各模组已有会话与失败降级（`*Failure.ts` 体系），不新开旁路。
4. **格式**：三家均渐进 mp4 混流 → 统一 `muted=true`，无 HLS/MSE 依赖（QQ 的 hls 档实测拿不到，反而省事）。B 站 DASH 无音轨路径保留。
5. **字段细节待实测**：酷狗 `/video/url` 回包结构、各家 MV 搜索条目字段，报告只给到模块源码与 docs 依据；实现时按 `kugou-provider-alignment` 用 `.env.local` 真服务逐个核对，不猜。
6. **错配体验**：官方库直连后错配概率大降；聚合搜索仍保留 `nameHit` 宁缺毋滥 + 手选记忆兜底。
7. **性能**：无新增重依赖；解析编排不变（500ms 防抖、seq 丢弃过期结果）；多源聚合注意搜索并发上限（建议按源串行或限 2 并发，失败快进）。

---

## 8. 实施批次建议

1. **P1 抽象 + 首家打通**：MvProvider 接口与注册表；`bili*` 归位为 provider 实现（行为不变）；**网易云** provider（本地 API 直接有 `/mv/*`，同源直连 + 搜索都简单）端到端跑通 → 验证多源链路。
2. **P2 酷狗 + QQ**：各自 `sources/<id>/main` 薄适配器 + op/路由接线；同源直连补齐三家；会话复用验证（VIP 档）。
3. **P3 聚合与 UI**：来源优先级/回退链、多源候选与徽标、pinned 迁移、设置页「MV 来源」、画质映射、i18n。
4. **P4 收尾**：D507/D605/D604 登记、`npm run dedicatus`、`npm run typecheck`、定向单测、独立子代理审查（两轮上限，按 `development-workflow`）。

粗估：P1 是大头（抽象重构 + 缝的基建）；P2/P3 并行度高；总体属于「一个完整功能」量级，与内置化（P1–P4）相当。

---

## 附：本次核对过的依据（供实现时复查）

- 现状实现：`electron/videoBackground/*.cjs`、`src/videoBackground/*`、`docs/video-background-plan.md`、`electron/main.cjs` 8105–8121（IPC 注册）。
- 网易云：`node_modules/@neteasecloudmusicapienhanced/api/module/{search,mv_url,mv_detail,artist_mv,simi_mv,ugc_mv_get}.js`；worker 装载见 `sources/netease/main/neteaseApiWorker.cjs`。
- 酷狗：`docs/ku-go-api-docs.md`（搜索 type=mv、/kmr/audio/mv、/video/url、/video/detail、/video/privilege、/artist/videos）；`node_modules/kugoumusicapi/module/{video_url,kmr_audio_mv,video_detail,video_privilege,artist_videos}.js`；接入点 `sources/kugou/core/kugouTransport.ts`（KUGOU_OPERATIONS/ENDPOINTS）、`sources/kugou/main/kugouApiBridge.cjs`（OPERATION_MODULES、会话注入）。
- QQ：`node_modules/@yakult-green-tea/qq-music-api/dist/src/routes/manifest.js`（/mv/list /mv/detail /mv/url /song/mvs）、`dist/src/services/mv/catalog.js`（GetMvUrls 实测注释：mp4/hls 档位、匿名限制）；接入点 `sources/qq/core/qqTransport.ts`、`sources/qq/main/index.ts`。
- 边界与登记：`AGENTS.md`、`src/mods/folium/sources/contract.ts`（能力只增规则、`x.<mod>.<name>@1` 自定义能力）、`dev/dedicatus/{storageKeys,ipcChannels,credentialWriters}.mjs`。
