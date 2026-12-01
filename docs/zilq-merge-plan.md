# Zilq 页与本地页合并方案

状态：方案与预览（未改代码）。预览见 `.workbuddy/previews/zilq-merge-preview.html`。

## 1. 目标

把一级页签「本地」并进「Zilq」，本地页原来的三个二级分区（单曲 / 专辑 / 歌手）成为 Zilq 的二级分区。
合并后：

- 一级只有 `Zilq`、`网易云`（当前在线音源）、`K歌`、`Navidrome`（启用时）。「本地」不再出现在一级。
- Zilq 的二级从 2 项变 5 项：`歌单`、`标签`、`单曲`、`专辑`、`歌手`。
- 语义上分两族：前两项是 Zilq 自己的数据（聚合歌单、速记簿标签），后三项是本地曲库。
  是否在两族之间加一条分隔线，见 §9 决策 2。

## 2. 交互与视觉

### 2.1 页头

- 一级胶囊：`Zilq / 网易云 / K歌`（+ 紧凑档的菜单按钮、Navidrome 启用时多一项）。
- 二级胶囊（贴着页头居中）：`[全部(map)] | [歌单] [标签] [单曲] [专辑] [歌手]`。
  沿用 `GridViewTabs` 的规则：选中项显示图标 + 文字，未选中只留图标，`title` 给全名。
  五个图标分别是 `ListMusic`、`Hash`、`Music`、`Disc3`、`User`（与现在两页各自的图标一致）。
- 同一行右侧是按分区变化的动作胶囊（沿用现有 `DesktopGrid3DSurface` 的动作位）：
  | 分区 | 右侧动作 |
  | --- | --- |
  | 歌单 | 新建歌单、调整歌单顺序、导入歌单、打开速记簿 |
  | 标签 | 打开速记簿 |
  | 单曲 | 导入文件夹、刷新（建议，见 §9 决策 3） |
  | 专辑 | 导入文件夹、刷新 |
  | 歌手 | 导入文件夹、刷新 |
- 搜索框占位与搜索目标随分区走：本地三项是「搜索本地歌曲…」，走本地搜索；歌单 / 标签沿用现在 Zilq 的行为（在线搜索）。
  单曲分区里那一行「搜索本地歌曲…」是**列表内局部检索**（现有 `LocalSongsSection` 的行为），与页头的全局搜索并存，不合并。
- 标题（`DesktopGrid3DSurface` 的 `title`，也是 GridMap 的面包屑）：歌单 = `Zilq 歌单`，其余 = 分区名。

### 2.2 各分区的身体

- 歌单：卡片墙（现有 `useLibraryHomeFolia` 的卡片，「我喜欢的音乐」在最前），点开进集合页。
- 标签：卡片墙，卡间距 96px（现有设定，用户定的），点开去「时刻」。
- 单曲：**不是墙**，是首页内平铺的曲目列表（现有 `LocalSongsSection`：播放全部、局部检索、排序、批量、去重、磁贴）。
- 专辑 / 歌手：卡片墙，带目录批量（现有 `useLocalHomeBatchConfig` → `GridMap` 的批选 / 隐藏 / 删除）。
- 空曲库：**不再整页替换**。现在专辑 / 歌手分区遇到空库会整页换成「还没有本地音乐」+ 导入按钮（连页签一起没了），
  合并后那样会把歌单、标签也一起藏起来。改成五个页签照常显示，三个本地分区各自显示空状态
  （文案沿用 `localMusic.noLocalMusic` / `noAlbumsFound` / `noArtistsFound`），空状态里给「导入文件夹」按钮。

### 2.3 紧凑档（窗口 < 960）

页头只显示当前一级组名（现在是「Zilq」），二级胶囊仍在下面一行；五个图标不换行。
现有 `isCompact` 分支不需要新逻辑，只是胶囊宽度从 2 项变 5 项（约 5×28 + map ≈ 200px），仍在页面正中。

## 3. 数据与状态

### 3.1 分区选择

新增/改造一个 store：`src/library/core/home/zilqHomeSection.ts`（由 `foliaHomeSection.ts` 改名扩展）。

```ts
export type ZilqHomeSection = 'playlists' | 'tags' | 'songs' | 'albums' | 'artists';
export const ZILQ_HOME_SECTIONS = [
    { key: 'playlists', labelKey: 'home.foliaSectionPlaylists', family: 'zilq' },
    { key: 'tags',      labelKey: 'home.foliaSectionTags',      family: 'zilq' },
    { key: 'songs',     labelKey: 'localMusic.songs',           family: 'local' },
    { key: 'albums',    labelKey: 'localMusic.albums',          family: 'local' },
    { key: 'artists',   labelKey: 'localMusic.artistSection',   family: 'local' },
] as const;
```

- 持久化：新键 `zilq_home_section`（登记进 `dev/dedicatus/storageKeys.mjs`，D507）。
  现在这个选择只在内存里（重开回歌单），合并后它同时代表「本地停在哪一行」，值得记下来。
- 迁移：读不到新键时，如果 `last_home_view_tab === 'local'` 或 `folia_local_music_last_row` 有值，
  就落到 `songs/albums/artists`（0→songs、1→albums、2→artists）；否则 `playlists`。
- 与 `localMusicState.activeRow` 的关系：`activeRow` 保留不改名（存储键 `folia_local_music_last_row` 不动），
  作为本地三项的镜像：选本地分区时同时写 `activeRow`；TUI 仍读 `activeRow`。方向是 store → activeRow 单向写，
  启动时从 `activeRow` 反向初始化一次。

### 3.2 目录会话（筛选 / 批选 / 隐藏）

`resolveHomeDirectoryKey` 需要知道分区：

| 分区 | directoryKey | 说明 |
| --- | --- | --- |
| 歌单 | `home:folia` | 与现在完全一致，旧的筛选状态不丢 |
| 标签 | `home:folia:tags` | 现在是在视图里手工拼 `${directoryKey}:tags`，收进 core |
| 单曲 / 专辑 / 歌手 | `directoryKey({ source: 'local', section })` | 与现在本地页一致，批量与筛选状态沿用 |

隐藏作用域：五个分区都是 `'local'`（现在 Folia 与本地已经共用 `'local'`，不变）。

### 3.3 列表句柄（命令面板 / 探针）

`useLibraryHomeListRegistration` 用 `tab: 'folia'`，`sections` 给五项（现在是 `tab:'folia'` 两项 +
`tab:'local'` 三项两个注册点）。命令面板的「当前列表」读到的分区名会从「本地 → 专辑」变成「Zilq → 专辑」。

### 3.4 性能

`useLibraryHomeLocal` 会一次算出文件夹 / 专辑 / 歌手三组（`buildLocalHomeGroups`，O(n) 且带排序）。
现在只在本地页跑；合并后如果无条件挂在 Zilq 上，歌单 / 标签两页也会白算。

处理：给 `useLibraryHomeLocal` 加 `enabled`，只在分区属于本地三项时构建；返回空 sections 时视图不渲染身体。
另外 `useLibraryHomeFolia` 只在歌单 / 标签分区需要，同样按需调用（可拆成两个子组件，各自只在自己的分区挂载）。

## 4. 逐文件改动

### 4.1 core（`src/library/core/home/`）

| 文件 | 改动 |
| --- | --- |
| `foliaHomeSection.ts` → `zilqHomeSection.ts` | 五项、`family`、`isZilqHomeSection`、store（带持久化）、`sectionOfLocalRow` |
| `homeSources.ts` | `resolveHomeTabs` 增加 `localInZilq` 参数，为真时不出 `local` 页；`resolveHomeGroups` 的 `GROUP_ORDER` 相应少 `local`；`resolveHomeDirectoryKey` 增加 `foliaSection` 参数（§3.2）；`resolveHomeHiddenScope` 不变 |
| `homeModel.contract.ts` | 注释更新（一级组去掉本地）；如加「本地分区显示」开关，`LibraryHomeTabVisibility.local` 语义改成「Zilq 里的本地三项」 |
| `useLibraryHomeSources.ts` | 透传 `localInZilq`；`tab === 'local'` 且合并时归一成 `folia`（读到旧存档 / 从 TUI 切过来） |
| `useLibraryHomeDirectory.ts` | 参数从 `localRow` 改为 `section`（五项），本地行由 `sectionOfLocalRow` 反推 |
| `useLibraryHomeLocal.ts` | 加 `enabled` |
| `useLibraryHomeFolia.ts` | 不变 |
| `localHomeModel.ts` | 不变（`LOCAL_HOME_SECTIONS` 的 key 直接复用，`row` 继续给 `activeRow` 用） |

### 4.2 grid（`src/library/suites/grid/home/`）

| 文件 | 改动 |
| --- | --- |
| 新增 `ZilqGrid3DView.tsx` | 合并后的页面：五项页签、按分区的动作、按分区的身体（墙 / 单曲列表）、按分区的目录 key 与焦点记忆 |
| `DesktopGrid3DSurface.tsx` | 把「页签 + 动作」那一行抽成 `HomeGridControls`（或加 `controls: 'built-in' \| 'external'`），让单曲分区复用同一行（现在单曲分支自己画一份 `GridViewTabs`，没有动作位） |
| `FoliaGrid3DView.tsx` / `LocalGrid3DView.tsx` | 逻辑并入 `ZilqGrid3DView` 后删除（`LocalSongsSection.tsx` 保留，作为单曲身体） |
| `Grid3D.tsx` | `homeViewTab === 'local'` 分支删除；`folia` 分支渲染 `ZilqGrid3DView` 并传本地相关 props（`localLibraryCatalog`、`directoryActions`、`playback`、`directoryTreesResource`）；搜索占位 / 搜索来源按分区算；`useLibraryHomeDirectory` 传 `section` |

焦点记忆：现在 `['folia']` / `['folia','tags']` / `['local', section]` 三套 key，统一成 `['zilq', section]`。
代价是每个分区第一次打开时回到第一张卡（一次性的）。

本地不可用（非 https、没有 File System Access）时：三个本地分区**禁用**、原因放 `title`（沿用 `resolveLocalUnavailableReason`，
现在是把整个「本地」页签禁用并给原因）。歌单、标签照常可用——这也是合并的一个附带好处。

### 4.3 Bravais（`src/library/suites/bravais/`）

- `BravaisHomeFolia.tsx` + `BravaisHomeSources.tsx` 里的 `BravaisHomeLocal` 合并成 `BravaisHomeZilq.tsx`：
  五项 section、`layerKey` 仍是 `home:folia`（换分区整面翻牌，不换层）、缝里工具按分区给
  （歌单工具 / 速记簿 / 导入文件夹 + 刷新）、`shortcutCards` 保留「全部歌曲」直达。
- Bravais 没有平铺列表：单曲分区点开就是全部歌曲的集合页（现有行为），墙上是专辑 / 歌手。
- `BravaisHome.tsx` 删 `tab === 'local'` 分支，`folia` 分支换成合并组件。
- `bravaisSeamQuickCells.ts`：本地导入两项的优先级挂到新名字下。
- 教学层：`ponderBravaisSeamGeometry.ts` 的 `tab: [homeTab(0..4)]` 改成 4 个；
  `PonderBravaisHomeSeamSurface.tsx` / `bravaisSeam.target.ts` 删 `home-local` 状态与那一步。

### 4.4 TUI（冻结）

`LibraryTuiHome.tsx` 是开发版、顶部只有「在线 / 本地 / Navidrome」三个来源，连 Zilq 组都没画。
合并后如果按 core 走，它会直接失去本地入口。因此给 core 留 `localInZilq` 开关：

- grid / bravais 传 `true`；
- TUI 不传（默认 `false`），行为与今天完全一致，零改动。

`resolveHomeSourceGroups` 里 `push('local', ...)` 保留，只有 TUI 会走。

### 4.5 设置 / 命令 / 文案 / 文档

| 位置 | 改动 |
| --- | --- |
| `useHomeLayoutSettingsStore.ts` `showHomeTabLocal` | 存储键 `show_home_tab_local` 不改（已发布）；语义从「显示本地页签」改成「在 Zilq 里显示本地三项」，默认 true |
| `HomePage.tsx` `O.tabLocal` | 文案改成「Zilq 的本地分区（单曲 / 专辑 / 歌手）」；`homeTabsVisibility` 的说明同步 |
| `navigationCommands.ts` | `home-local` 命令**保留 id**（用户可能绑了快捷键）：先试 `setTab('local')`（TUI 仍认），返回 false 时把 Zilq 分区设为 `songs` 再 `setTab('folia')`。不能直接退回 `selectHomeViewTab('local')`——那会把 store 写成一个已经没有页面的 key。另加 `zilq-songs / zilq-albums / zilq-artists / zilq-tags` 四条（先写分区 store 再 `setTab('folia')`，不能复用 `createHomeTabCommand`） |
| i18n `zh-CN/en/in/vi` | 新增命令文案、设置文案、分区组名（如果需要分隔线/组标题）；分区标签复用现有 `home.foliaSection*`、`localMusic.*`，不新增重复文案 |
| 帮助文案 `help.*homeTabs` / `homeSections` | 「一级页签：Zilq、当前在线音源、本地、Navidrome」改成三项 + 「Zilq 里五个分区」 |
| `docs/CODEMAP.md` | 合并完成后跑 `npm run codemap` 重新生成 |

## 5. 迁移与兼容清单

- `last_home_view_tab === 'local'` → 启动落到 `folia` + 旧 `activeRow` 对应的分区（不丢用户位置）。
- `folia_local_music_last_row`：保留，继续作为本地三项的镜像。
- 目录会话：歌单 `home:folia`、本地 `local:<section>` 都不变，筛选 / 批选 / 隐藏状态照旧。
- 隐藏的歌单 / 专辑 / 歌手：作用域 `'local'` 不变，继续生效。
- 命令 id `home-local` 保留；旧的快捷键绑定不会失效。
- `LibraryHomeTabKey` 里的 `'local'` 保留（TUI 还在用），只是 grid / bravais 不再产出这一页。

## 6. 测试与验证

- 单测
  - `test/unit/library/core/homeSources.test.ts`：新增 `localInZilq: true` 的用例（不产出 local 页、分组少一组、顺序）；
    现有用例默认 `false` 全部照旧通过。
  - 新增 `zilqHomeSection.test.ts`：迁移（旧 tab=local + row）、五项的 row 映射、越界回落。
  - `resolveHomeDirectoryKey`：四个 key 的对应关系（歌单保持 `home:folia`）。
- 组件 / UI：`test/ui` 里补一条「Zilq 五项页签」的截图用例；切到单曲分区后列表可见。
- 实机：按项目约定用 `launcher/cdp.mjs eval` 在调试版上验证——
  读 `document.querySelectorAll('[data-grid-view-tab]')` 应为 5 项、切分区后 URL/状态不变、
  本地列表行数与库一致；再从旧存档（把 `last_home_view_tab` 写成 `local`）重启验证迁移。
- `npm run typecheck` 每次改动后跑；`npm run lint` 等整体改完、用户发话再跑。

## 7. 风险

| 风险 | 说明 | 处理 |
| --- | --- | --- |
| 五页签在窄窗口挤 | 五项图标 + map 约 200px，紧凑档页头中间放的是组名，二级行照旧居中 | 只需实测 960 / 720 两档 |
| 本地分组计算搬到 Zilq | 大曲库（万首级）歌单页也会白算 | §3.4 的 `enabled` |
| 单曲分区没有「墙」 | 与其他四项的视觉节奏不同（列表 vs 墙） | 这是现有设计（本地页就是这样），保留 |
| 焦点记忆重置 | key 从三套并成一套 | 一次性，写在交付说明里 |
| Bravais / 教学层漏改 | 教学会指向不存在的「本地」页签 | §4.3 一并改，或临时把教学那一步跳过 |
| TUI 失去本地入口 | core 去掉 local 页后 TUI 无入口 | `localInZilq` 开关，TUI 不传 |

## 8. 实施顺序

1. **P1 core + grid**：`zilqHomeSection`、`homeSources`、`useLibraryHome*`、`ZilqGrid3DView`、`Grid3D`。
   这一批就能看到最终效果，先给用户过一遍。
2. **P2 Bravais**：合并 `BravaisHomeZilq`、删 local 分支、教学层。
3. **P3 外围**：设置项语义、命令（保留 `home-local` + 新增四条）、帮助文案、i18n 四语。
4. **P4 收尾**：单测补充、`npm run codemap`、typecheck、最后按用户要求跑 lint 与独立审查。

## 9. 需要你拍板的点

1. **顺序**：`歌单 · 标签 · 单曲 · 专辑 · 歌手`（本方案默认，本地三项追加在后面）。
   备选：把本地三项放前面（`单曲 · 专辑 · 歌手 · 歌单 · 标签`），如果本地才是主要用法。
2. **分隔线**：两族之间加一条 1px 竖线（`GridViewTabs` 现有 map 前后的同款）。默认加，视觉上能看出
   「前三项是 Zilq 自有、后三项是本地曲库」。
3. **单曲分区要不要导入 / 刷新**：现在本地页的单曲分区右侧是空的。默认加上（与其他本地分区一致）。
4. **设置里的「本地」开关**：保留并改语义（默认），还是直接删掉、本地三项常显。
5. **标签卡间距**：仍是 96px，还是合并后与其他墙统一。

## 10. 实施记录（2026-11-30 晚）

按 P1 → P4 落地，与上面方案一致的部分不再重复，这里只记执行中的偏差与发现。

- 分区选择存进 `zilq_home_section`；旧存档（`last_home_view_tab = local` + `folia_local_music_last_row`）迁移时**顺手把新键写下来**，
  否则第二次启动会回歌单（首会话看起来正常，容易漏）。
- 设置里的两个开关各管一族，且都真的管用：关掉「本地」只剩歌单与标签；关掉「Zilq」只剩本地三项（这一页此时只为本地留着，
  否则本地曲库没有入口），当前项落到还开着的那一族，不改写存下的选择。两个都关掉时这一页不出现。
  `home-folia` 命令的可用性跟着「Zilq 或本地开着」走，`home-local` 与四条 `home-zilq-*` 本地命令跟着「本地开着且可用」走。
- 本地不可用（非 https）时三个本地分区禁用并带原因，歌单与标签照常可用。
- 网格的页面模型抽到 `useZilqGridHome.tsx`（选择、动作、批量、目录 key、列表句柄），`ZilqGrid3DView` 只剩画（180 行）；
  「页签 + 动作」那一行抽成 `HomeGridTabRow`，墙与单曲页共用。
- Bravais 合并成 `BravaisHomeZilq`：粒子里 `单曲` 是一张「全部歌曲」卡的墙（不是直接打开集合），其余四项与网格一致。
- 命令：`home-local` 保留 id，先试 TUI 的 `local` 页、再落 Zilq 单曲；新增 `home-zilq-{tags,songs,albums,artists}`，
  本地三项在设置关掉或本地不可用时不出现在命令面板。
- 教学层：一级页签画 3 个（Zilq / 在线 / Navidrome），换页签那一步改成点 Zilq、展示它的五个分区（状态 `home-zilq`）。
- 测试：新增 `zilqHomeSection.test.ts`（含旧存档迁移与回写）、`homeSources.test.ts` 的 `localInZilq` 用例；`ponderSurfacePins` 快照按 4 个页签更新；
  `layerBoundaries` / `localGridTargetContract` 指向新文件名；`home-local` 命令断言改为落到 `folia`。
- 未做：`test/component/homeBehavior.spec.ts` 仍按「本地页 = 文件夹 / 专辑 / 歌手」写，这个前提在本地页改成分区页那次
  （songs / albums / artists）就已经过期，需要和那次改动一起更新；`npm run codemap` 与 `npm run lint` 按项目约定留到收尾统一跑。
