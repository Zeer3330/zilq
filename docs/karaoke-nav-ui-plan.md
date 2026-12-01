# K 歌导航页与播放页 K 歌面板 UI 修改计划（2026-11-30）

配套文档：`docs/karaoke-implementation-plan.md`（P0–P3 音频/算法实施计划）、`docs/karaoke-plan.md` §16（路线决策）。
本文只规划 **UI 与导航/数据接线**，本轮不落地代码。可交互预览：`docs/karaoke-nav-preview.html`
（与现有 `docs/karaoke-*-preview.html` 同惯例，mock 数据、原生 JS、单文件）。

两个交付面：

- **A 播放页 K 歌面板优化**：把 P0–P3 的新能力映射成舞台/抽屉/结算页控件。
- **B 首页新增一级「K 歌」组**：与 Folia(Zilq)、在线（酷狗/网易云）、本地、Navidrome 同级；
  组内两个二级页：「首页」「我的」。

---

## A. 播放页 K 歌面板优化

### A1 控件 → 落点 → 依赖的实施项

| 控件 | 落点 | 依赖实施项 |
| --- | --- | --- |
| 耳返抽屉：「校准延迟」按钮 + 校准值/时间、实测往返显示 | `src/karaoke/monitor/MonitorDrawer.tsx` 延迟区 | P0-1、P1-3 |
| 耳返抽屉/舞台头：收音健康 chip（过小/爆音/嘈杂） | 新 `monitor/InputHealthChips.tsx`，舞台头挂一行 | P2-4 |
| 调音台抽屉：人声 preset 选择（5 档） | 新 `karaoke/drawers/MixerDrawer.tsx`（从 KaraokeStage 抽出） | P2-6 |
| 调音台抽屉：「智能伴唱」开关 | 同上 | P2-5 |
| 调音台抽屉：升降调 stepper（现有 UI，接上音频后可用态） | 同上 | P0-2 |
| 结算页：「自动对齐」按钮 + 按句偏移摘要 | 新 `karaoke/settle/AlignRow.tsx` | P2-1 |
| 结算页：修音强度滑杆 + 逐句勾选 | 新 `karaoke/settle/CorrectRow.tsx` | P3-1 |
| 结算页：降噪三档（关/门限/RNNoise） | 新 `karaoke/settle/DenoiseRow.tsx` | P2-3 |
| 结算页：五维雷达（音准/节奏/完整/气息/技巧） | 新 `karaoke/settle/ScoreRadar.tsx`（一次性 SVG，非高频） | P2-7 |
| 结算页：导出菜单（WAV/AAC/MP3/MV/干声） | 新 `karaoke/settle/ExportMenu.tsx` | P3-2 |

### A2 结构约束

- `KaraokeStage.tsx` 已 1203 行，远超警戒值：**新 UI 一律进相邻新文件**
  （`karaoke/drawers/`、`karaoke/settle/`、`karaoke/monitor/InputHealthChips.tsx`），
  舞台只留装配与传参；顺手把现有调音台/背景抽屉 JSX 抽出去（单独一个挪动提交，先计划后挪，
  按 `file-modularization`）。
- 控件复用：抽屉内下拉 `CustomSelect`、滑杆沿用 `kstage-slider`、图标 lucide；
  确认类（删除作品、独占音频重启）走 `ConfirmDialog`。
- 热路径：健康 chip 与智能伴唱状态只在**离散变化**时进 React state（100 ms 节流 tick 内比较新旧）。
- 实施项未落地前控件**先落地为禁用态 + tooltip 说明依赖**，不写假逻辑；
  因此 A 面可与 B 面并行，且每个控件随对应实施项批次点亮。
- i18n：所有新文案三份 `en/zh-CN/in`（`karaoke.*` 命名空间下新增子键）。

---

## B. 首页「K 歌」一级组

### B1 注册（与 Zilq/酷狗/本地同级）

首页是两级页签：一级组、组内页（`src/library/core/home/homeSources.ts` 头注）。新增：

1. `homeModel.contract.ts`：`LibraryHomeGroupKey` 加 `'karaoke'`；`LibraryHomeTabKey` 加
   `'karaoke-home' | 'karaoke-mine'`。
2. `homeSources.ts`：
   - `GROUP_ORDER` 插为 `['folia','online','karaoke','local','navidrome']`（用户要求的同级顺序）。
   - `homeGroupOfTab`：两个新页归 `'karaoke'`。
   - `resolveHomeTabs`：追加两页（受 `visibility.karaoke` 开关控制；组不可用原因：无）。
   - `resolveHomeGroups`：karaoke 组落点固定 `'karaoke-home'`（从别的组进入时）。
   - `resolveHomeDirectoryKey` / `resolveHomeHiddenScope`：karaoke 页不参与目录筛选/隐藏，
     给独立 key（`home:karaoke-home` / `home:karaoke-mine`），隐藏作用域沿用 local 或不适用（写明）。
3. 设置 → 主页与歌单（`pages/HomePage.tsx`）：加「K 歌」组开关（kit `Row`+`Toggle`），
   visibility store 加字段；锚点登记 `settingsAnchorModel.ts`。
4. 三套 suite 的首页只加**接线**，页面本体共享：
   - grid：`Grid3D.tsx` 的一级胶囊由 `resolveHomeGroups` 驱动（自动出现）；组内页渲染挂
     `KaraokeHomeSurface` / `KaraokeMineSurface`（新文件，见 B2）。
   - bravais：`BravaisSeamHome.tsx` 加一行 seam 入口（参照 `BravaisHomeExplore` 的挂法）。
   - tui：`LibraryTuiHomeLists.tsx` 加来源分组（`resolveHomeSourceGroups` 同步加 karaoke）。
5. 命令面板：`karaoke-home` / `karaoke-mine` 两条 navigation 命令（`createHomeTabCommand`），
   三份 i18n + 中英文关键词。
6. 存储：记住的页沿用现有 home tab 记忆机制（组由页推出，不新增记忆键）；
   `visibility.karaoke` 的新键登记 `dev/dedicatus/storageKeys.mjs`（D507）+ store 快照（D501）。
   功能性设置，不进外观导入导出（`appearanceDestinations.mjs` 写明去向）。

### B2 「首页」三个区块

UI 本体放新功能目录 `src/components/app/home/karaoke/`（界面），数据/规则放
`src/library/core/karaoke/`（服务层不 import 界面，守边界）：

1. **搜索框**
   - 样式复用 `BravaisSeamSearch` / `HomeSearchHistory` 的视觉语言（预览里同款）。
   - 数据：`omni.searchSongs`（默认 active provider），框旁平台小胶囊可切酷狗/网易云
     （`omni.searchProviderSongs`）；历史复用现有搜索历史机制。
   - 结果行点击 → 走现有播放 port 播这首歌并进 K 歌会话（`enterKaraoke` 现有入口），
     不在导航页里另造会话逻辑。
2. **最近唱过**
   - 新 store `useKaraokeRecentStore`（`src/library/core/karaoke/`，`use*Store` 命名守 D501）：
     LRU 10 条 `{songKey, title, artist, coverUrl, providerId, sungAt, bestScore}`；
     写入点：`finishTake` / 保存 take 时（`KaraokeStage` 一行接线）；键 `folia_karaoke_recent`（D507）。
   - 区块样式**复用探索页横排卡片行**：`ExploreSections.tsx` 的 `EXPLORE_TOKENS` / `EXPLORE_PILL`
     与卡片骨架（bravais 侧对应 `BravaisSeamHomeRow`）；卡角加「上次 82 分」徽标；点击 = 再唱一次。
3. **歌曲推荐（无限下拉）**
   - **新区块样式** `KaraokeFeedRow`：单列、一行一首。骨架取 `CollectionTrackList.tsx` 的行结构
     （封面/标题/艺术家/时长/动作），信息密度与标签位取探索页卡片（`EXPLORE_TOKENS`）；
     行尾两个动作：播放、唱。来源标签：`酷狗·最近播放` / `网易云·我喜欢` 等。
   - 数据服务 `karaokeFeed.service.ts`（core/karaoke/）：
     - **四个池**：kugou-最近播放、kugou-我喜欢、netease-最近播放、netease-我喜欢。
     - 我喜欢：账户摘要 `collections` 里认 liked 歌单 → `omni.getCollectionTracks` 整份读缓存。
     - 最近播放：provider 契约加 `getRecentPlayTracks?(userId, page)`，**实现留在
       `sources/<id>/`**（酷狗 `/user/history`、网易云 `/user/record`，按
       `kugou-provider-alignment` 对齐真实接口，不猜结构），omni 透传；
       平台不给时退回应用自己的 `recentPlays.ts` 记录（按 provider+账户过滤）——写明这是降级源。
     - **抽取规则**：首屏每池随机 10 首 = 40；每次下拉再抽 40（每池 10）；池内无放回洗牌，
       抽尽重洗；相邻批去重（跨批允许重复，池子有限，写明）。
     - **预取**：当前批渲染后即后台抽下一批 40 存 `nextBatch`；下拉直接消费缓存再预取下一批
       → 下拉零等待。池读取失败/未登录：该池出登录引导卡（复用账户视图），其余池照常。
     - 池缓存 TTL（会话内 + 手动「换一批」重读）；不在下拉路径上做网络请求。
   - 无限滚动：哨兵 + IntersectionObserver（参照探索页滚动记忆 `exploreScroll`）；
     行长列表用 `react-window` `List`（reuse-project-utilities），不裸 `.map()` 几百行。
   - store：`useKaraokeFeedStore`（core/karaoke/，D501 位置合规）：batches / nextBatch /
     pools 状态 / 预取状态；会话级，不持久化（最近唱过才持久化）。

### B3 「我的」

- 统计卡一行四张：唱过次数 / 平均分 / 最佳连击 / 累计时长——由 take 记录聚合（纯函数，可测）。
- **我的作品**：主进程已有落盘 `userData/karaoke/takes/<id>`（`main.cjs:8051`）。
  新 IPC `karaoke-list-takes`（first-party，登记 D605）回列表
  `{id, songTitle, artist, score, savedAt, hasWav}`；行 actions：预览（播 wav）、导出（接 P3-2）、
  删除（`ConfirmDialog confirmVariant="danger"`，新 IPC `karaoke-delete-take`）。
- 练唱计划入口：占位卡「即将上线」，不实现（§16 不做清单里的产品层，留位不留逻辑）。

### B4 登记点汇总

- 存储键：`folia_karaoke_recent`、visibility.karaoke 对应键（D507/D501）。
- IPC：`karaoke-list-takes`、`karaoke-delete-take`（D605 first-party + 原因）。
- 命令：`karaoke-home`、`karaoke-mine`（navigation）；三份 i18n + 关键词。
- provider 契约：`getRecentPlayTracks` 进 `src/mods/folium/sources/contract.ts` 公开契约 +
  omni 能力位；平台实现各留 `sources/<id>/`（平台名次数表 `platformNamePlaces.ts` 同步）。
- i18n：`home.karaokeTab`、`karaoke.nav.*`、`karaoke.feed.*`、`karaoke.mine.*` 三份。

### B5 测试与验收

- 纯逻辑单测（`test/unit/karaoke/`）：抽取（每池 10、相邻批去重、抽尽重洗）、预取消费顺序、
  最近唱过 LRU=10、`homeSources` 组推导/落点/visibility、take 聚合统计。
- UI：热加载开发版看（testing-strategy）；导航页三 suite 各走一遍；不加截图测试。
- 验收：下拉消费预取批无网络等待（DevTools network 面板验证）；未登录池出引导不拖垮整页；
  最近唱过满 10 淘汰最旧；K 歌组在设置关掉后三 suite 都不出现。

### B6 批次

- C1：B1 注册 + 首页骨架（搜索/最近唱过/推荐空态）+ 命令/设置/i18n。
- C2：B2 推荐服务 + 预取 + 无限滚动 + KaraokeFeedRow。
- C3：B3 我的 + A 面控件（禁用态先行，随 P0–P3 批次点亮）。
- 每批收尾按 `development-workflow` 独立审查；C2 碰异步预取与池缓存，不算简单修复。
- B 面不依赖 P0–P3，可并行；A 面控件点亮依赖对应实施项。

### B7 执行记录（2026-11-30）

已落地：

- C1：`homeSources`/类型/四份 i18n/`Grid3D`/`BravaisHome`/`LibraryTuiHome`/命令页签全部接好；
  `src/components/app/home/karaoke/` 有 `KaraokeHomeSurface.tsx`、`KaraokeMineSurface.tsx`、`karaokeHome.css`。
- C2 的纯逻辑与「最近唱过」：
  - `src/karaoke/karaokeRecent.ts`：LRU 10、按播放键去重、坏数据读成空；写入点只有一个——
    `useKaraokeStore.enterKaraoke()`（进会话那一刻的当前曲目），舞台里换歌不算新的一场。
    存储键 `folia_karaoke_recent` 已登记进 `dev/dedicatus/storageKeys.mjs`（D507）。
  - `src/components/app/home/karaoke/karaokeFeed.ts`：四池分批（每池 10/批 40、相邻批去重、池底重洗、
    池间轮转混排），纯函数、可传 `random` 复现。
  - `KaraokeHomeSurface` 的「最近唱过」已读真实数据，会话结束会立刻刷新。
  - 单测 `test/unit/karaoke/karaokeHomeFeed.test.ts`（8 例）。

C2/C3 后续落地（同日下午）：

- **池数据接线**：`src/library/core/karaoke/karaokeFeed.service.ts` 读四池。
  `*:recent` 用本机 `folia_recent_plays`（`recentPlaysOf`，已搬到 `src/library/core/home/explore/`，
  老路径留兼容层），`*:liked` 走 `omni.getProviderLikedSongIds` → `getSongDetails`。
  每池独立超时 3 秒 + 兜底：一个池失败只显示自己的提示，不拖垮整页。
- **搜索**：输入停 300ms 后查，`酷狗/网易云/全部` 三个胶囊；全部走 omni 当前平台，
  独立 `session`，不抢主搜索状态；结果与推荐共用 `KaraokeFeedRow`。
- **预取与无限滚动**：`useKaraokeFeedStore` 首批 40 首后立即算好下一批，
  `IntersectionObserver` 哨兵进视口只消费内存批；下拉路径不发网络请求。
  实测（CDP）：滚动一次行数 20 → 40，无等待。
- **播放口**：`src/karaoke/karaokePlayPort.ts`——App 登记 `playSong`，导航页只调这个口，
  「唱」= 载入后 `enterKaraoke()`，「播放」= 只载入，不摸 `usePlaybackStore` 内部。
- **C3**：`karaoke-list-takes` / `karaoke-delete-take` / `karaoke-read-take` 三个 first-party IPC
  （`electron/karaokeTakes.cjs`，D605 已登记）；作品列表支持试听、四种格式再导出、危险确认删除；
  统计卡由 `karaokeTakeStats.ts` 纯函数聚合。网格首页补了 K 歌二级页签（首页/我的），
  TUI/Bravais 由各自的来源分组渲染。
- **测试**：新增 `karaokeTakeStats` / `karaokeTakes` / `karaokeFeedStore` / `karaokePlayPort` 四组单测。

仍未做（非代码）：真人五维标注与三项盲听 A/B（`test/manual/karaoke-score-calibration/`），
以及主进程重启后对三个新 IPC 的实机回归（预加载函数已在页面里，但常驻主进程尚未注册 handler）。

实机缺陷修复（同日 CDP 回归）：

- 「这个池读取失败」整页提示：根因是酷狗 `user_playlist` 上游持续返回
  `HTTP 502 / error_code 20017`（`omni.getProviderLikedSongIds('kugou', …)` 复现），
  只影响 `kugou:liked` 一池；UI 原先按「任一池 error」整条挂红字。现在改为：
  有歌时只显示 `{{pools}}暂时读不到，已跳过`（点名「酷狗 · 我喜欢」），
  只有四池全读不到才显示原失败文案；四份 locale 同步加键。
- 红心池数据也补了降级：首页那张「我喜欢 1771 首」的卡片来自账户缓存的
  `collections`（`trackCount` 仍是 1771），所以看起来歌单在；但 `getLikedSongIds`
  必须先打 `user_playlist` 拿 collection id，这一步被拒。现在失败时从缓存的
  `collections` 里取同名「我喜欢」的 id，改走 `omni.getCollectionTracks`
  （`playlist_track_all`，实测仍正常）读 60 首；没有缓存歌单才仍标 error。
  CDP 回归：四池 statuses 全 ok，推荐里出现「Counting Stars / OneRepublic / 酷狗 · 我喜欢」，
  失败提示消失；单测 `karaokeFeedService.test.ts` 覆盖降级与无缓存两条路。
- 推荐行来源标签：原来按行号 `index % 4` 猜池，池失败时会把「最近播放」误标成「我喜欢」；
  `BatchPlan` 现在带与 `songs` 一一对应的 `sources`，store 与 `KaraokeFeedRow` 读真实池。
- 两级导航重叠：`KaraokeGridTabsRow` 原来和在线组一样 absolute 浮在顶部，
  在线页会与在线页签叠在一起、K 歌页又会盖住搜索框。现在只在 K 歌组激活时渲染，
  并改走正常文档流；CDP 实测一级页签 y=36–68、二级 y=94–118、搜索框 y=142，互不重叠。

---

## C. 预览说明

- `docs/karaoke-nav-preview.html`（**v2，实机风格校准版**）：K 歌导航首页/我的。
  视觉按 §D 实机基线重做：全屏模糊壁纸垫底、zinc-950 底、white/5 面板 + white/10 描边、
  rounded-full 胶囊 + backdrop-blur 12px、激活胶囊白底黑字、底部播放胶囊与右下头像/左下 suite chip；
  导航层主操作（唱）= 白胶囊，粉色 accent 只留给舞台/结算。
  交互：组/页签切换、搜索下拉、无限下拉（每批 40、预取状态条）、作品删除。
- `docs/karaoke-settle-preview.html`（**新增：完成面板升级预览**）：三步流
  ① 成绩结算（总分/五维雷达/逐句成绩+修音候选勾选）→ ② 混音修音（自动对齐±600ms/修音强度/
  降噪三档/preset 五档/智能伴唱/声伴比/总线限幅）→ ③ 导出保存（WAV/AAC/MP3/MV/干声/移调伴奏 +
  MV 分辨率与字幕选项 + 保存进我的作品）。舞台世界视觉（暗紫+粉 accent+琥珀分数），胶囊语言同实机。
- `docs/karaoke-stage-panel-preview.html`（**新增：播放页 K 歌面板优化预览**）：「现状 / 优化后」两版可切换，
  侧窗 400 宽、舞台世界配色；包含头部第二行（升降调 / 段落 / 收音）、进度条、歌词带左右跳句、
  两行功能栏（完成本曲为主按钮）、智能伴唱提示、调音台抽屉（含 5 档音效的待接禁用态）。
  左栏逐条标注「新增 / 调整 / 待接」和原因。方案见 §F。
- `docs/karaoke-finish-preview.html`（**新增：完成面板大改预览**）：全屏完成页，两步「① 作品 / ② 导出」；
  成品播放器置顶、成绩条、5 个工具位（降噪/人声均衡/片段重唱/原声/音效）、逐句表带重唱、
  右侧音效卡与音量、底部「重唱 / 制作 MV / 保存作品 / 导出」；抽屉含降噪四档、人声均衡、片段重唱选句。
  方案见 §H。
- 各预览互链；全部 mock 数据与原生 JS；封面渐变占位（不引外部图）。
- 预览只表达布局与交互意图，不代表最终像素规格；落地以本文落点与项目控件为准。

---

## D. 实机视觉基线（2026-11-30 CDP 只读观测）

观测方式：attach 实机 dev Electron 的 CDP（`--remote-debugging-port=9223`，主窗口
`http://localhost:3000/`），只读 `Page.captureScreenshot` + `Runtime.evaluate` 取 computed style；
**未导航、未点击、未改进程状态**。证据：会话 workspace `look/live.png`、`look/live-samples.json`、
`look/live-info.json`。第二轮组件级采样时主窗口 CDP 会话被其它调试任务占用（连接被拒），即停止，
不抢连接；其余基线由首轮采样 + 实机截图 + 源码核对补足。

| 项 | 实机值 | 预览落地 |
| --- | --- | --- |
| 底色 / 文字 | `#09090b`(zinc-950) / `#f4f4f5`(zinc-100) | `--bg/--tx` |
| 面板 / 描边 | `white/5` / `white/10`；浮层卡片 `rgba(18,18,20,.88)` | `--panel/--line/--card` |
| 胶囊 | `rounded-full` + `backdrop-blur 12px` + `0 8px 24px rgba(0,0,0,.28)` | 组胶囊/页签/搜索/播放条 |
| 激活态 | 一级组激活 = **白底黑字**；二级页签激活 = white/10 亮胶囊 | 同 |
| 壁纸 | 全屏主题壁纸 + 大半径模糊 + 暗罩（卡片浮在其上，无大白面板） | CSS 光斑模拟 + `rgba(9,9,11,.42)` 罩 |
| 滚动条 | track `#18181b` / thumb `#3f3f46` / hover `#52525b` | 同 |
| 字体栈 | `ui-sans-serif, system-ui, "Noto Sans CJK SC", "Source Han Sans SC", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei"` | 同 |
| 字号 | 根 16px；输入/行 14px；副标题 12px；区块标题 18px 加粗 | 同 |
| 顶栏布局 | 左 wordmark+齿轮；中组胶囊；右搜索胶囊（white/5、rounded-full、左图标） | 同 |
| 底部 | 中置播放胶囊（shuffle/时间/进度/音量/红心）；右下头像+圆钮；左下 DEV suite chip | 同 |
| 舞台世界 | 暗紫渐变 + 粉 accent（歌词/主按钮）+ 琥珀分数；与导航层 zinc 世界分离 | 结算预览沿用 |

设计结论：v1 预览的"纯暗紫卡片 + 粉 accent 导航"与实机不符，已废；**导航层 = zinc + 白胶囊 +
模糊壁纸；舞台/结算层 = 暗紫 + 粉**。新区块样式 `KaraokeFeedRow` 的行骨架据此定稿：
透明行 + hover white/5 + 分隔 white/5，封面 44/圆角 8，来源 = 平台色点 + white/60 文字。

## E. 完成面板升级设计（随 P0–P3 模块升级）

现状：完成本曲后只有总分 + 保存（`KaraokeStage.tsx` 结算段），无混音/修音/导出入口。
升级为三步流（预览 `karaoke-settle-preview.html`），落点全部新文件、舞台只装配：

1. **成绩结算** `karaoke/settle/ScoreSummary.tsx`：总分+超越百分比+最佳连击；五维雷达
   `ScoreRadar.tsx`（P2-7，一次性 SVG）；逐句成绩行 `LineScoreList.tsx`（分数+音准/节奏 tag+
   修音候选勾选，勾选态传给修音步）。
2. **混音修音** `karaoke/settle/MixRepairPanel.tsx`：
   - 对齐卡 `AlignRow.tsx`（P2-1）：自动对齐按钮 → 整体偏移 + 按句偏移摘要；手动 ±600ms 滑杆。
   - 修音卡 `CorrectRow.tsx`（P3-1）：强度滑杆 + 逐句勾选（默认勾选 <85 分句）。
   - 降噪卡 `DenoiseRow.tsx`（P2-3）：三档 seg，与耳返同档同源。
   - 效果卡 `PresetRow.tsx`（P2-6/P0-3）：五档 chips + 参数摘要（preDelay/衰减/wet）；
     智能伴唱开关（P2-5）；声伴比滑杆；总线限幅/−14 LUFS 只读摘要（P0-4）。
3. **导出保存** `karaoke/settle/ExportPanel.tsx`（P3-2）：格式卡 WAV/AAC/MP3/MV/干声/移调伴奏；
   MV 子选项（分辨率/字幕/音高带画面）走现有 alphaExport 流水线；进度条；保存复用
   `karaoke-save-take`，保存后进「我的」作品列表。

约束：结算期音频渲染走离线渲染（不占实时耳返链）；所有滑杆/开关只写 take 级参数对象，
点「应用/导出」才渲染，避免边拖边重渲染；i18n 三份；控件复用 kit/CustomSelect/lucide。
批次：随 B6 的 C3 落地骨架（禁用态），各卡随对应 P 项点亮。

### E.1 落地状态（2026-11-30 第二轮）

已按上表拆成组件并接进 `KaraokeStage`：

- `karaoke/settle/ScoreSummary.tsx`：总分 / 等级 / 五维条 + 雷达（`ScoreRadar` 增加尺寸参数并导出 `scoreAverages`）/ 逐句成绩。
- `karaoke/settle/LineScoreList.tsx`：逐句成绩与修音范围共用一张表（`compact` 只留序号 / 歌词 / 分数）；
  分数取段落 `KaraokeSegmentResult`，标签按 pitch / rhythm / completeness 阈值。
- `karaoke/settle/MixPanel.tsx`：声伴对齐（自动对齐 + 手动 ±600ms + 按句摘要）/ 修音强度与逐句勾选 /
  降噪三档 / 音效 preset 与真实链参数摘要 / 智能伴唱 / 声伴比 / 总线说明。
- `karaoke/settle/ExportPanel.tsx`：格式卡（WAV / FLAC / MP3 / M4A）、干声、MV + 录制进度 + 落盘路径。
- 结算卡由 560 加宽到 960（`.kstage-result-card.kstage-settle`），正文可滚动、步脚固定在底部；
  顶部改成歌曲胶囊 + 升降调 pill + 步条。
- 手动微调延迟：写 `take.delayMs`，350 ms 合并后重做两轨（`changeDelay`），与自动对齐共用同一条参数；
  手动改会清空逐句偏移（以手动为准），界面按句一行随即显示「整曲统一偏移」。

未做 / 口径修正：

- 预览里的「超越 76% 的演唱」没有真实分布可依，落地改为「等级 + 最佳连击 + 段数 + 平均句分」，不编百分位。
- MV 的分辨率 / 字幕开关主进程尚未支持（`mv/mvRecorder.ts` 固定 720p、无字幕参数），导出页只写实际能力。
- 「移调伴奏」需要主进程单独导出移调后的伴奏，未接，导出页不出这张卡。
- 音效 preset 目前只作用于成品人声链；耳返链是固定 `VOCAL_CHAIN_PARAMS`（`monitor/monitorEngine.ts:65`）。
  结算页文案因此写明「音效只改成品人声链，耳返固定参数；混响档位两边同源」，
  不再声称 preset 同时驱动耳返。要让调音台里的 preset 真正可听，先做 §F 的待接项。

## F. 播放页 K 歌面板优化（2026-11-30 第二轮）

预览：`docs/karaoke-stage-panel-preview.html`（左侧「现状 / 优化后」切换，左栏逐条标注改动性质）。

### F1 现状（`KaraokeStage.tsx` 渲染段）

| 区块 | 现在 | 行号 |
| --- | --- | --- |
| 头部 | 封面 + 歌名 + 「逐字对齐」+ 收音 chip（仅异常时出现）+ K歌中 + 退出 + 钉住 + 收起 | `:1284-1311` |
| 分数 | 总分大字 + 本段 / COMBO / 等级 | `:1313-1329` |
| meters | 音准 / 节奏 / 完整度 三根条 | `:1331-1342` |
| 音准板 | 图例（麦克风 / 引导音准来源）+ canvas | `:1344-1356` |
| 歌词带 | 上一句 / 逐字填充 / 下一句 / 起唱倒数；滚轮进预览选句 | `:1358-1380` |
| 功能栏 | 一行 5–6 个 44px 按钮：原唱 / 耳返 / 调音台 / 重唱 / MV 背景 / 完成本曲 | `:1382-1399` |
| 抽屉 | 耳返（`MonitorDrawer`）、调音台（伴奏 / 原唱 / 开启音量 / 智能伴唱 / 升降调 / 混响）、MV 背景 | `:1401-1453` |

### F2 改动清单

新增：

1. **头部第二行** `kstage-pills`：升降调 −/+（`setKey`，±5）、段落 `章节/总数`（`sectionStartsOf` 已有）、
   收音状态 chip 常显（现在 `level === 'ok'` 时不显示，安静的人看不出「麦克风在工作」）。
   落点：`karaoke/stage/StagePills.tsx`（新文件），舞台只传 `key` / 段落 / `inputHealth.level`。
2. **进度条**：`01:42 / 04:29`，读 `readLiveLyricTime()` 与 `duration`（都要 100 ms 节流，别进帧循环）。
3. **歌词带左右跳句**：`jumpToLyric(lineIndex ± 1)` 已有，只加两颗按钮；跳句会截断已录人声，
   按钮 `title` 写明「会丢弃这一句之后的录音」。
4. **智能伴唱状态提示**：音准板右上角 chip「原唱渐入 x%」，只在 `smartGuideOn && !guideOn` 且
   `smartTargetRef.current > 0` 时显示；离散变化才进 state（沿用现有 100 ms 档，不新增定时器）。

调整：

5. **功能栏改两行**：第一行 4 个（原唱 / 智能伴唱 / 调音台 / 耳返），第二行「重唱 1fr + 完成本曲 2.2fr」，
   完成本曲用 accent 实心 —— 现在六个按钮同权重，收尾动作没有主次。
6. **原唱按钮只做开关**，音量统一收到调音台的推子（现在按钮和推子两个入口，推子拖到 0 时按钮仍写「开」）。
   点按钮后同步一次推子（`guideGainOfPercent`），并写偏好键（见 §F4）。
7. **智能伴唱提到功能栏**（现在藏在调音台抽屉第三行），抽屉里保留一份，两处共用一个 `toggleSmartGuide`。

待接（先落禁用态 + 说明，不写假逻辑）：

8. **调音台加 5 档音效 preset**：耳返链目前固定 `VOCAL_CHAIN_PARAMS`（`monitorEngine.ts:65`），
   换档听不出差别。先让 `KaraokeMonitorEngine.attach` 接 `presetId` 并读 `presetOf(id).chain`，
   再把 chips 从禁用改为可点；成品侧 `changePreset` 已经是现成路径。

### F3 结构约束

- `KaraokeStage.tsx` 已 1700+ 行：新 UI 一律进 `karaoke/stage/`（`StagePills`、`FnGrid`），舞台只装配；
  顺手把调音台抽屉 JSX 抽成 `karaoke/drawers/MixerDrawer.tsx`（单独一个挪动提交）。
- 热路径：进度与「原唱渐入」只挂到已有的 100 ms `lastUi` 档，禁止每帧 `setState`；
  音准 canvas 的绘制频率（33 ms）不变（见 `frontend-runtime-guardrails`）。
- 段落数来自 `sectionStartsOf`（已按原唱停顿切段），不另造一套段落判定。
- 新文案进四份 locale（`en` / `zh-CN` / `in` / `vi`，沿用本轮新增键的命名）。

### F4 与原唱开关记忆的关系

原唱偏好落在 `karaokeSettingsStore` 的新键 `folia_karaoke_guide_on`（D507 已登记）：

- `enterKaraoke`：按偏好恢复开关，并把推子设到「开启音量」；偏好是关就保持 karaoke 预设的人声 0。
- `toggleGuide`：写偏好（下一次进会话 / 重唱照此恢复）。
- `finishTake`：结算前临时关掉，**不写偏好** —— 唱完这一首不该改用户「下次还要原唱」的选择。
- `restart`：重唱时按偏好恢复（结算那次关掉过）。

### F5 批次

- F-1（无依赖，可先做）：头部 pills（升降调 / 段落 / 收音常显）、进度条、歌词带左右跳句。
- F-2：功能栏两行 + 完成本曲主按钮、原唱单一入口、智能伴唱上栏 + 渐入 chip。
- F-3（依赖音频侧）：耳返链接 preset → 调音台 chips 点亮；同时把调音台抽屉抽成 `MixerDrawer`。
- 每批收尾按 `development-workflow` 审查；F-1 碰 100 ms 节流路径，不算简单修复。

### F6 落地记录（2026-11-30，第二轮收尾）

按用户要求先落 F-2 的核心两项（原唱三态、MV 背景保留）：

- **原唱三态**：`applyGuideMode('on' | 'smart' | 'off')`，功能栏一颗按钮循环（原唱开 → 智能伴唱 → 原唱关），
  档位由 `guideOn` / `smartGuideOn` 派生。两档互斥：选智能先把原唱关掉，推子交给策略；
  切档同时写 `folia_karaoke_guide_on` / `folia_karaoke_smart_guide` 两个偏好，并同步推子
  （开 = 开启音量，智能/关 = 0）。智能档用 mint 配色与 Sparkles 图标区分。
- **调音台对齐同一语义**：抽屉里的「智能伴唱」开关改走 `applyGuideMode`（开着原唱时打开智能 = 切档）；
  拖动「原唱」推子视为手动接管（>0 记开、0 记关，只改会话态，不写偏好）。
- **功能栏两行**：上行 原唱三态 / 调音台 / 耳返 / MV 背景（没有 MV 模组时自动三列），
  下行 重唱 1fr + 完成本曲 2.2fr（accent 实心）。MV 背景按钮按用户要求保留。
- **智能渐入提示**：音准板右上角 `原唱渐入 n%`（`kstage-guide-fade`），只在策略目标离散变化时更新（100 ms 档）。
- **重唱/新一场**：`beginTake` 清 `delayMs` / `alignOffsets`；重唱同时读回原唱与智能两个偏好。
- **F-1 部分落地**（同日第二轮）：头部第二行 `kstage-pills`（升降调 −/+、段落 n/N、原唱档位状态、右对齐退出），
  分数区下方进度条 `kstage-progress`（整秒更新，不跟 100 ms 档）；退出按钮从头部挪进第二行。

仍未做（只在预览里）：

- 歌词带左右跳句（`jumpToLyric` 现成，只差两颗按钮；跳句会截断已录人声，需要确认交互）。
- 收音状态常显（现在只有异常时出 chip）。
- 调音台 5 档音效（待耳返链接 preset）。

后续按 F-3 推进：先改 `monitorEngine` 读 `presetOf(id).chain`，再把 chips 从禁用改为可点。
## G. 舞台面板观感与提示触发（2026-11-30，第三轮）

对应 `KaraokeStage.tsx` / `karaokeStage.css` / `cue.ts`。

### G1 引导音准条

- 原来是一根 3 px 的虚线（`setLineDash([5,5])`），一截音一段短线，面板宽 400 时远看像噪点。
- 改成圆角短条：未唱准 7 px、唱准 9 px，宽至少 10 px；命中时填充转 mint 并描一道亮边。
  `roundRect` 不可用时退回 `rect`（老 Chromium 也不会报错）。
  最窄 10 px 是第二轮调的：120 ms 的短音在 400 宽面板上原本只有 5 px，画出来是个点，
  看着像离群噪声。
- 音符间距只由 `buildPitchEnvelope` 的合并规则决定，画面不会连成一条曲线。

### G2 每段唱完弹本段分数

- `finishSegment` 之后 `setSegmentPop({ score, seq })`，在分数区右上弹「+80」：
  1 s 内上浮淡出，`onAnimationEnd` 清掉状态（不加定时器）。
- 按分数换色：≥80 mint、≥60 amber、其余红。`seq` 保证连续同分也能重播动画。
- 粒度是「一句 / 一个评分段」，与面板上的「本段」是同一个概念（不是整首的分段）。

### G3 歌词带

- 整块居中（原来靠左），当前行 `justify-content: center`。
- 前 2 行 + 当前行 + 后 3 行，越远越淡：`kstage-prev2` / `kstage-prev` / `kstage-cur` /
  `kstage-next` / `kstage-next2` / `kstage-next3`。
- 带高 152 px（专注态 132），`pick-open` 仍是 280。

### G4 起唱提示的触发条件（根因与修正）

现象：音准图一片空白，歌词处却在倒数 3 / 2 / 1。

根因有三层：

1. `isSectionStart` 在 `envelope` 为空时按歌词首字间隔兜底（`gap >= 2.4 s`），这段判断从不看有没有音。
2. 引导音高只来自原唱人声分轨，覆盖本来就稀疏：实测某首歌 681 个字里 117 个有音高，
   间奏、纯器乐段、原唱没唱的行整段没有音符。
3. `cueAt` 只看时间窗，不看这一句有没有音符 —— 于是「空白音准图 + 3 秒倒数」同时出现。

修正（`cue.ts`）：

- `cueAt` 增加可选 `envelope`：**整首有音准、但这一句 ±0.4 s 内没有音符时不提示**。
- 整首都读不到音准（没有原唱分轨）时不套这条规则，保留歌词间隔兜底 —— 那种歌没有图可看，
  只剩时间对齐能用。
- 预览选句跳转的强制倒数不受影响（`onlyIndex` 明确由用户触发）。
- 单测补 3 例（整首为空退回、整首有音但该句无音不提示、该句有音才提示）。

已知数据问题（不在本轮范围）：部分歌词行会出现重复字（如「才才觉觉得得」），来自歌词数据的
`words` 本身，不是渲染重复；需要单独查歌词解析/来源。

### G4 修订：改为按引导音间隔触发（2026-11-30 晚）

原规则（上方）把「段落」和「起唱提示」绑在一起，并用 10 秒当倒数长度。实测歌曲开头跟着唱时
只能看到 6 秒（目标行 6.47 s 起唱），且 1.7 s 的普通换气也会被判成新段落，提示指向第二句。

- 新增 `cuePointsOf`：只看引导音准图 —— 本行第一个引导音的起点 − 前面最近一个引导音的终点
  **超过 10 秒**才给提示；首句以歌曲 0 秒为上一个终点（前奏够长才提示）。间奏行整行跳过
  （残留的呼吸、和声不算提示点，也不吃掉下一句的间隔）。
- 倒数窗口回到 3 秒（`CUE_LEAD_SEC = 3`），只在起唱前 3/2/1。
- 整首没有引导音准时不提示；跳句的强制倒数也要求那一行有引导音。
- 面板「段落 1/3」仍用 `sectionStartsOf` 的旧口径，与起唱提示解耦，不再共用 `sectionStarts`。
- 单测 `test/unit/karaoke/cue.test.ts` 15 例，含截图里的 0.8 s / 1.7 s 间隔回归。

### G5 离群音符与补缺三档调参（2026-11-30）

按「视觉 → 收严离群 → 放宽补缺」逐档改，每档跑一次单测。全部在 `src/karaoke/pitch.ts` / `KaraokeStage.tsx`。

| 档 | 改动 | 位置 | 代价 |
| --- | --- | --- | --- |
| 1 视觉 | 引导条最窄 6 → **10 px**，条高 6/8 → **7/9 px** | `KaraokeStage.tsx` `drawPitch` | 无（纯渲染）；短音不再像点 |
| 2 离群 | `snapToLocalPitch`：时长上限 0.45 → **0.6 s**，偏离门槛 8 → **5 半音** | `pitch.ts:651` | ≤0.6 s、5 半音以内的小跳进会被抹平；>0.6 s 的持续音不受影响 |
| 3 补缺 | `fillLocalGaps`：间隙 0.8 → **1.2 s**，允许跳进 2 → **3 半音** | `pitch.ts:557` | 会补出原唱没唱的一小段（只补前后音高接近的）；>1.2 s 或 >3 半音仍留空 |

单测：`test/unit/karaoke/pitchRange.test.ts` 22 → 28 例，补了 5 半音/0.55 s 会归位、
>0.6 s 不归位、1 s 空档会补、>1.2 s 与 >3 半音不补这几条边界。

实机观察（某首歌，引导进度 46%）：74 个音、中位时长 0.37 s、中位间隙 0.16 s、>1.2 s 空档 7 处。
短音仍占 65%，但现在画成至少 10 px 的短条。

顺带确认：引导数据是**分帧渐进填充**的（`phase: loading` 时 envelope 只覆盖已算完的部分），
所以「音准图空白」也可能是这一首还在算，不一定是过滤掉了。

## H. 完成面板大改（参考唱吧/全民K歌，2026-11-30）

参考图四张：完成页主界面、人声均衡 sheet、个性音色 sheet、降噪程度条目。
预览：`docs/karaoke-finish-preview.html`（可交互，mock 数据）。

### H1 参考结构拆解

| 区域 | 参考做法 | 说明 |
| --- | --- | --- |
| 顶栏 | 返回 + 歌名(可切版本) + 「反馈」 | 只放身份与出口 |
| 播放器 | 播放键 + 进度条 + `00:23/00:42` | **整页最上面就能试听成品**，调参后立即重听 |
| 工具行 | 降噪 / 人声均衡 / 片段重唱 / 原声 / 音效 | 5 个扁平方块，图标 + 两字标签 + 角标状态 |
| 音效区 | 分类 tab（我的/推荐/场景/声音质感/趣味/明星）+ 两行卡片 + 分页点 | 卡片带「唱VIP」角标 |
| 混音 | 人声音量 / 伴奏音量 两条滑杆 | 底部常用，永远可见 |
| 底部条 | 重唱 / 制作 MV / 发布作品（主）/ 保存 | 主操作只有一个 |
| 二级面板 | 人声均衡（人声移动 / 音色调节 / 均衡器预设）、个性音色（声线列表）、降噪程度（无/低/中/高） | 都是「底部抽屉」，不离开完成页 |

### H2 与 Folia 现状的映射

| 参考控件 | Folia 现状 | 本轮设计 |
| --- | --- | --- |
| 成品播放器 | 有（第二步内 `<audio>`，且要等「生成成品」） | **提到页面顶部第一屏**，拿 `result.wav` 直接播；去掉「生成成品」这个门槛（预览混音本来就会产出） |
| 降噪 | 三档（off/gate/rnnoise） | UI 四档（无/低/中/高）；无=off、低=gate、中=rnnoise、**高=更重的 RNNoise（需给 vocalDenoise 加强度参数，先落禁用态）** |
| 人声均衡 | 无；只有手动对齐与 5 档 preset | 抽屉三块：人声移动（= 现有手动 delay ±600 ms）、音色调节（低沉↔明亮，接 preset 的 mud/presence）、均衡器预设（8 组 EQ 参数，新建数据文件） |
| 片段重唱 | 无（只有整曲重唱、滚轮跳句） | **本轮新增交互 + 技术方案见 H5** |
| 原声 | 已有三态（原唱开/智能伴唱/关） | 工具行第二个位置的「原声」直接复用三态 |
| 音效 | 5 档 preset chips | 卡片网格 + 分类；5 档对应「推荐」，其余分类先占位 |
| 个性音色（AI 声线） | 无，且需要模型 | 不做，位置不放占位以免假承诺 |
| 逐句成绩 | 有，纯展示 | 每行加「重唱」按钮 + 修音勾选 + 分数；表头放修音强度与全选 |
| 保存 / MV | 有（保存到作品、录制 MV） | 底部条：重唱 / 制作 MV / 保存作品 / 导出 |
| 发布作品 | 无分享体系 | 用「保存作品」（进「我的」），不出现「发布」字样 |

### H3 信息架构：三步并两步

```
旧：① 成绩结算 → ② 混音修音 → ③ 导出保存
新：① 作品（成绩 + 逐句 + 修音 + 混音 + 成品试听）→ ② 导出与保存
```

理由：混音参数和成绩是同一屏的两件事，来回切步骤打断「听 → 调 → 再听」的循环；
成品由预览混音自动产出（`result.wav`），「生成成品」这个按钮本来只是确认态，合并后直接给播放器。

### H4 布局规格（2026-11-30 修订：逐句成绩并入成品预览）

```
顶栏 54          关闭 / 歌名·歌手·时长 / ① 作品 · ② 导出
成绩条 62        总分 + 等级 + 五维条 + 连击/句数/平均
成品预览卡      播放器（播放 · 进度 · 时间 · 成品徽标 · 重新混音）
                 歌词列表：只列录制区间内的句子，约六行可滚；当前句放大高亮
                 每句行末固定「分数 + 重唱」，左侧是修音勾选
工具行 58        降噪 / 人声均衡 / 片段重唱 / 原声 / 音效
音效+音量       音效 10 格（5 列两行）｜人声 / 伴奏 / 修音三条滑杆
底部条 64        重唱本曲 ……… 制作 MV / 保存作品 / 导出
```

- 歌词列表就是逐句成绩：不再单独放表格；点某句 = 跳到该句试听（`seek`）。
  行首勾选框**只在修音模式里出现**（见 H5.2），平时不占视觉注意力。
- 行内容顺序：勾选 → 序号 → 歌词（超长省略）→ 偏项标签 → 分数 → 「重唱」。块宽 1040 居中，避免宽屏上分数飘到最右。
- 当前句放大到 19px 并用 accent 背景；唱过的行降低透明度；未勾选修音的行进一步变淡。
- 成品默认区间 = 开始录制 → 点「完成」（`spans` 的首尾），与全民K歌/酷狗唱唱一致；
  没唱的前奏/尾奏保留伴奏、人声为静音，不按「最后唱到的句子」自动截尾。片段演唱/剪切是显式功能，不在这条默认路径上。
- 导出步骤复用第二步：格式卡 + 进度条 + 保存卡，内容列 1140 居中。

### H5 片段重唱：技术方案

可行，且不需要重写录音链路：

1. `KaraokeRecorder.rotate(seekSec, reason, cut)` 已有 `cut` 开关；当前跳句用 `cut=true`（砍掉之后的录音）。
   重唱一句用 **`cut=false`**：只把播放头拉回这一句前 3 秒，旧数据保留。
2. `vocalTimeline.buildVocalTrack` 写样本是 `out[at] = ...`（**覆盖**，不是相加），
   所以重录窗口内的新人声会自然替换旧人声，窗口外不受影响 —— 这是关键，不用另做拼接。
3. 录音到 `line.end + 0.6 s` 自动 `rotate` 回进入前的播放位置并 `resume`，继续正常跟唱。
4. 成绩：`finishSegment` 目前是 **append**，重唱会重复计分。新增 `retakeSegment(result)`（按 `index` 覆盖），
   并让 `totalKaraokeScore` 按 index 去重（取最后一次）。
5. 与对齐/修音的关系：重录的行若落在 `alignOffsets` 里会被再平移一次，进入重唱前把该行偏移清掉并重算；
   `correction` 对人声整体生效，重录后需要再点一次「应用修音」。
6. 不做撤销（保留旧 PCM 成本高）：只允许「再重唱一次」覆盖。

落点：`KaraokeStage` 的 `retakeLine(index)` + `KaraokeRecorder.rotate(..., false)` + `useKaraokeTakeStore.retakeSegment`；
UI 状态 `retakeLine`（选句模式）与录制中的横条提示。

### H5.1 片段选取交互（2026-11-30 三次修订：照参考图做独立选段页）

- 入口两处：句子行末的「重唱」（开始 = 这一句，结束 = 这一句 + 3，夹到末句）；
  工具行「片段重唱」（开始 = 当前播放句，结束同规则）。
- 选段页（不再用小抽屉）：标题「选择重唱部分」+ 副标「重唱选中的歌词，在原录音中替换」；
  歌词列表左列显示该句分数；选中区间整块高亮，首行上方「开始」胶囊 + 虚线 + 端点圆点，
  末行下方同样一条虚线与「结束」胶囊；底部固定整宽「开始重唱」，上方一行范围摘要。
- 范围调整两种都行：
  1. **拖开始/结束线**（主交互）：按住「开始」或「结束」标记上下拖，拖到哪一行就落在哪一行；
     拖到列表上下边缘会自动滚动，能拖到屏幕外的句子（`pointermove` 挂在 window 上，重渲染不会断）。
  2. **点句子**：点靠前的句子改开始、点靠后的改结束、点中间的句子就近移动一端。
  摘要实时显示 `00:45 – 01:19 · 共 4 句 · 时长 34 s`。
- 歌词列表整段可滚动预览（首尾渐隐），打开选段页时自动把选段滚到视野中央；
  主页面歌词列表同样可滚动，播放时当前句自动跟随。
- 点「开始重唱」后 3 秒倒数 → 录制中（范围内逐行高亮、按钮变「重录中」）→ 完成后替换这段分数并重算总分。
  左上返回箭头 = 取消，不改任何数据。

### H5.2 逐句修音：模式化（2026-11-30 二次修订）

- 「人声均衡」抽屉里放一个 **逐句修音** 开关：
  - 关（默认）：整曲按修音强度处理，歌词行不显示勾选框；
  - 开：关闭抽屉并进入 **修音模式**，每行出现勾选框，点击句子 = 勾选/取消（此模式下不跳转试听）。
- 修音模式下歌词底部换成一条范围条：`修音范围 · 已选 11/12 句 · 点句子勾选或取消 · 全选 / 清空 / 完成`，
  点「完成」退出模式、保留选择。
- 非模式但已开启逐句修音时，提示行显示 `按句修音 · 已选 n 句 · 调整`，点「调整」重新进模式。
- 语义不变：勾选只改 `correctionOf()` 的目标音符谱，不影响评分、导出、重唱范围；修音强度为 0 时整段不生效。

### H6 批次

- H-1：布局改版（全屏两栏、播放器置顶、成绩条、工具行、底部条），控件沿用现有能力（不新增音频功能）。
- H-2：片段重唱（H5 全部步骤 + 单测：覆盖语义、成绩去重、退出清理）。
- H-3：降噪第四档、音色调节、均衡器预设（纯参数接线，随 preset 数据文件一起）。
- H-4：音效卡片分类（把 5 档搬进「推荐」，其余分类占位）。

验收：成品在第一屏就能播；调任一参数后 300 ms 内可重听；重唱某句后该句分数被替换、总分不重复计入；
四份 i18n；不新增 IPC。
