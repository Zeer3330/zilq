# KTV 歌词动画：GitHub 前十个项目调研（方向 A 定稿）

> 2026-11-29。star / 许可 / 最后更新时间取自 GitHub API（同一时点），代码结论读的是源码与 README，不是简介。
> 本版取代上一版的「两条路线可行性判断」：方向 A（自动生成 KTV 歌词动画）已定，方向 B 只保留素材结论（第 5 节）。
> 与 `docs/karaoke-oss-research.md`（分离人声 / 音高 / 打分）互补，不重复。

---

## 0. 结论

1. **这个品类里没有「KTV 歌词动画库」。** 前十名全是应用、工具或渲染器——所以没有能直接 `npm i` 的东西，只有能移植的做法。
2. **逐字扫色的工业级实现只有 AMLL 一个**（2,222★，AGPL-3.0，与本项目同许可，可直接移植）：双层明暗 + 逐词 `mask-image` 渐变 + Web Animations API。
3. **前十里有三个是「生产时间轴」的工具**（Aegisub / LDDC / 163MusicLyrics），说明这个品类真正的门槛不在动画，而在**逐字时间**——我们已经有 `syllables`，等于跳过了最贵的一步。
4. **素材侧：GitHub 上没有任何 CC0 视频素材库**（搜索证据见 5.1）。合规可用的是 Coverr / Pexels / Pixabay，其中只有 Coverr 在许可里明确写了「可以构建进 app」。但首选其实是不下载——见 5.3。

---

## 1. 口径与榜单

### 1.1 入选标准

一个项目入选，必须满足：**存在由逐字 / 逐音节时间驱动的歌词视觉**，或**生产这种视觉所需的时间轴与字幕文件**。据此：

- 只有行级滚动高亮的（如 YesPlayMusic 33,787★）→ 排除，它不是 KTV 形态。
- 纯 ASR / 分离 / 播放器壳 → 排除（属另一份文档的范围）。
- 仓库不含源码的（如 Lyricify-App 7,426★，`language: null`）→ 排除。

### 1.2 排名（★ 取数 2026-11-28）

| # | 项目 | ★ | 许可 | 语言 | 它是什么 |
| --- | --- | --- | --- | --- | --- |
| 1 | [chthollyphile/folia-major](https://github.com/chthollyphile/folia-major) | 13,683 | AGPL-3.0 | TS | **就是我们自己**（18 个内置歌词样式 + 6 个背景） |
| 2 | [SPlayer-Dev/SPlayer](https://github.com/SPlayer-Dev/SPlayer) | 7,353 | AGPL-3.0 | TS | 逐字歌词 + 桌面/任务栏歌词（原生 Rust 层），已进维护模式 |
| 3 | [ddddxxx/LyricsX](https://github.com/ddddxxx/LyricsX) | 5,261 | MPL-2.0 | Swift | macOS 歌词，自定义 LRCX 格式带 **word time tag** |
| 4 | [jitwxs/163MusicLyrics](https://github.com/jitwxs/163MusicLyrics) | 4,251 | Apache-2.0 | C# | 网易云/QQ/汽水 歌词获取 + 逐字 LRC/ASS/SRT 导出 |
| 5 | [Aegisub/Aegisub](https://github.com/Aegisub/Aegisub) | 3,382 | BSD 系 | C++ | KTV 特效的源头工具链（karaskel / kara-templater / `\k` 标签） |
| 6 | [amll-dev/applemusic-like-lyrics](https://github.com/amll-dev/applemusic-like-lyrics) | 2,222 | AGPL-3.0 | TS | 逐词播放器组件（DOM + 流体背景），事实上的逐字扫色参考实现 |
| 7 | [chenmozhijin/LDDC](https://github.com/chenmozhijin/LDDC) | 1,908 | GPL-3.0 | Python | 逐字歌词下载匹配，导出逐字 LRC / 增强 LRC / SRT / ASS |
| 8 | [rzru/nightingale](https://github.com/rzru/nightingale) | 1,571 | GPL-3.0 | TS | 神经网络分轨的 K 歌应用（带打分），Docker 部署 |
| 9 | [UltraStar-Deluxe/USDX](https://github.com/UltraStar-Deluxe/USDX) | 1,318 | GPL-2.0 | Pascal | 卡拉 OK 游戏，音符条 + 逐字高亮 + 判定窗口 |
| 10 | [libass/libass](https://github.com/libass/libass) | 1,211 | ISC | C | `\k` 系列的语义定义者 |

榜外（11–16，仍具参考价值）：pikaraoke 946 · KaraokeEternal 935（MP3+G / CDG 位图字幕）· performous 649 · jassub 214 · Trinkle23897/karaoke 198（YouTube → 分离 → 逐字字幕 → 出片）· nomadkaraoke/karaoke-gen 192。

排除项及理由见附录 B。

---

## 2. 前十个逐个看

### 2.1 Folia（13,683★）——第 1 名是我们自己

这不是竞品调研，是自查。榜单说明两件事：**这个品类没有库，只有应用**；而我们在「歌词动画」这一维上已经是 star 最高的实现，18 个内置样式、6 个背景、逐音节数据、htdemucs 分轨、音高评分都已具备。

所以 KTV 的定位必须清楚：它不是第 19 个样式，而是**另一个语义**——「跟唱提示」而不是「歌词观赏」。观赏样式追求留白、呼吸、克制；KTV 追求几米外可读、扫色与时间严格对齐、下一句可预读。两者共用一套数据，但不能共用一套视觉判断。

### 2.2 SPlayer（7,353★）——把歌词画到系统 UI 里

Electron + Vue/TS，卖点是逐字歌词与「桌面歌词 / 任务栏歌词」。值得看的是它的分层：

- `native/taskbar-lyric/`（Rust）通过 Windows UI Automation（`uia.rs`、`uia_watcher.rs`）读取任务栏按钮位置，再把自己的窗口贴上去（`strategy/win10.rs`、`win11.rs` 分别为两代任务栏写定位策略）。
- 渲染层与定位层分离：歌词排版在 web 侧，贴附由原生侧负责。

**可借鉴**：如果 KTV 要做「K 歌时歌词上电视/副屏」，这套「web 排版 + 原生贴附」的分工比纯 CSS 可靠。**不必借鉴**：它是 AGPL-3.0 但已进维护模式（→ SPlayer-Next），架构在迁移，不适合当依赖。

### 2.3 LyricsX（5,261★）——逐字标签的文本格式

macOS 歌词应用，MPL-2.0（文件级 copyleft，允许把单个文件搬进别的项目）。

真正的贡献是格式：它定义了 **LRCX**，在普通 LRC 基础上加 `word time tag`（逐字时间标签）与多语言翻译，且**向下兼容 LRC**——没有逐字标签时退化成行级。

**可借鉴**：我们导出/导入时也该有「逐字可退化」的中间格式；`syllables` 缺失时用行时长按字数均分只是兜底，不应当成常态。**不必借鉴**：它的动画本身很朴素，是平台级（菜单栏/桌面）呈现，不是 KTV 视觉。

### 2.4 163MusicLyrics（4,251★）——时间轴的批量生产

C#/WPF，抓网易云、QQ 音乐、汽水音乐的歌词，支持预览、编辑、翻译、**格式转换**，可批量导出逐字 LRC / ASS / SRT 并写回标签。Apache-2.0。

**可借鉴**：它的「源 → 中间模型 → 多格式导出」分层。我们的 `lyricSources` 只到中间模型，缺「导出成别人能用的格式」这一步；做 ASS 导入/导出时这是最省事的参照。**不必借鉴**：抓取源的实现（我们有 omni 与各平台音源，不应另开旁路）。

### 2.5 Aegisub（3,382★）——KTV 特效的语法源头

KTV 圈子里那批「几百个特效模板」全部长在它上面：`.ass` 里的 `\k` 系列标签 + `kara-templater`（Lua 宏，配 `karaskel.lua`）把「每字时长」变成模板变量（`template syl` / `template line` / `template furi`）。

`\k` 系列的语义（第十名 libass 是它的权威实现）：

| 标签 | 行为 |
| --- | --- |
| `\k` | 瞬间变色（无扫光），KTV 里最常用也最廉价 |
| `\kf` / `\K` | **平滑扫过**，从字左到右推进——真 KTV 味来自它 |
| `\ko` | 描边先亮，填充后到 |
| `\kt` | 把计时起点推到后面（用于前奏、间奏后的对齐） |

**可借鉴**：这套标签是「KTV 动画的最小语义集」。我们自绘时把这四个行为各实现一遍，就等于覆盖了 90% 的模板效果。**不必借鉴**：那批 Lua 模板（`Seekladoom` 的 481/1300 个）是 Aegisub 的元编程产物，许可多数未声明，跑起来还要 karaskel + Yutils——只当效果目录看。

### 2.6 AMLL（2,222★）——唯一值得整段移植的实现

这是本轮调研最有价值的发现，因为它把「逐字扫色」拆到了正确的粒度。读 `packages/core/src/lyric-player/dom/` 的源码，得到四个可直接搬走的决定：

**(1) 双层明暗，而不是「未唱的字隐形」。**
`line-brightness.ts` 把整行 DOM `cloneNode(true)` 出一个**暗色副本**（`lyricMainLineDim`）绝对定位在原行下面，原行提亮为亮层，然后用 `mask` 在亮层上逐词开口。结果是：唱过的字亮、没唱的字是暗的但**仍然可读**——KTV 恰恰要求这个（观众要提前看到下一句）。这对我们是个修正：单层渐变文字在「未唱部分」会变成透明，屏幕上一片空。

**(2) 扫色是一个「虚拟扫光头」在整行上从左到右移动，不是每个字各自变色。**
`animation/mask/animator-web.ts` 的 `generateWordKeyframes()` 会遍历**整行所有词**推进一条统一时间轴：先处理词前的停顿区间（`advancePauseTimeline`），再处理词内推进，遇到注音（ruby）走 `advanceRubyWordTimeline` 按注音段细分。每个词只负责自己那段，但时间是同一条线——所以停顿、拖长音、注音都对得上。

**(3) 用 Web Animations API 的暂停动画当时钟。**
每个词建一个 `element.animate(frames, { duration: 整行时长, fill: "both" })`，然后立刻 `pause()`；播放时只做一件事：

```ts
a.currentTime = t          // t = 歌词时钟 - 行开始时间
isPlaying && t < endTime ? a.play() : a.pause()
```

**这一条最值得抄**：seek、暂停、用户 offset、静态预览全都天然正确，且不触发任何 React 重渲染。我们现有样式大量依赖 motion value + 每帧计算，在 KTV 这种「每字一个遮罩」的密度下会明显更贵。

**(4) 渐变宽度按字高取比例。**
`fadeWidth = word.height * context.wordFadeWidth`，再 `generateFadeGradient(fadeWidth / (word.width + padding*2))` 生成 `mask-image`，`mask-size` 按整行比例铺开。**硬边 KTV 就把这个系数设成 0**，软边设 0.2–0.3，一个参数就切换两种风格。

**不必借鉴**：它的歌词模型（自带 LRC/YRC/TTML 解析）、流体背景（`bg-render/` 一套 GLSL + kmeans 取色）——我们已有等价物，且它的时钟模型与 `lyricTime` 不同。

### 2.7 LDDC（1,908★）——没有逐字时间时怎么补

逐字歌词下载匹配工具：多线程匹配 QQ/酷狗/网易云与 Lrclib，导出逐字 LRC、增强 LRC、SRT、ASS。GPL-3.0。

**可借鉴**：它证明了「逐字时间」在中文歌里是可批量获取的（平台侧 QRC/KRC 本来就带），所以我们的策略应该是**优先拿平台的逐字歌词，而不是自己跑 ASR**。**不必借鉴**：作为 GPL 程序集成；只当离线补轴工具用（用户自己跑）。

### 2.8 nightingale（1,571★）——打分与歌词同屏

TS 全栈 + Docker，神经网络分轨（自带模型），卖点是「任何歌都能唱 + 打分」。歌词动画本身很朴素。

**可借鉴**：K 歌场景里歌词与**评分/音高**同屏的空间分配——我们 `KaraokeStage` 已经有这套信息，KTV 模组要决定的是「评分条放哪、会不会挡字」。**不必借鉴**：它的分离/部署形态（我们 GPU 侧已有 htdemucs）。

### 2.9 USDX（1,318★）——音符条与谱面格式

UltraStar 谱面 `.txt`：`#BPM`、`#TITLE`，每行 `: 起始拍 持续拍 音高 歌词`——**一个字一行，这就是最原始的逐字 KTV 数据**。渲染上是「音符条 + 当前字高亮 + 判定窗口」。

**可借鉴**：音符条（引导音高条）的画法与判定窗口语义；我们 `src/karaoke/pitch.ts` 已经有音高包络，缺的只是「把它画成条」。**不必借鉴**：Pascal 实现与 .txt 谱面（我们不该引入第三种时间格式）。

### 2.10 libass（1,211★）——`\k` 的裁判

ISC 许可的 C 渲染器，Aegisub 预览与所有播放器（含 jassub、mpv、VLC）的实际渲染者。

**可借鉴**：如果做 ASS 导入，碰撞、描边、字体回退、`\k` 的边界行为都要以它为准，否则「导入后和原片不一样」。**不必借鉴**：不要为背景歌词引入它——jassub 的 1MB wasm + COOP/COEP + 字体投喂，对「歌词层」是过度工程。

---

## 3. 十个项目合起来教了什么

| # | 结论 | 出处 |
| --- | --- | --- |
| 1 | 扫色 = 虚拟扫光头沿整行推进，含词间停顿与注音细分 | AMLL `generateWordKeyframes` |
| 2 | 双层：暗字打底 + 亮字遮罩，未唱的字要可读 | AMLL `line-brightness.ts` |
| 3 | 用 WAAPI 暂停动画 + `currentTime` 当时钟，零重渲染、seek 天然正确 | AMLL `animator-web.ts` |
| 4 | 边缘宽度 = 字高 × 系数，0 为硬边（KTV），0.2–0.3 为软边（流行） | AMLL `wordFadeWidth` |
| 5 | 视觉语义只需 4 个：瞬间 / 扫过 / 描边先亮 / 计时后推 | Aegisub `\k` 系列 |
| 6 | 排版比特效重要：对比度、平衡断行、注音位置 | Trinkle `subtitle_style.py`（PIL 逐帧，含 WCAG 4.5 对比度校验、`annotated_lines` 注音排版） |
| 7 | 逐字时间优先取平台源，不自己 ASR | LDDC |
| 8 | 音符条与评分条是 K 歌的第二套视觉，要和歌词抢空间 | USDX / nightingale |

第 6 条补一句：Trinkle（榜外 198★）不走 ASS，而是 **PIL 逐帧渲染 PNG + ffmpeg 合成**，逐字扫色用 `ImageChops.multiply(字区域, 行 mask)`，还画了进度条（`rounded_rectangle`）与间奏圆点（`ellipse`）。质量高（能做对比度校验、注音、平衡断行），代价是慢。**这印证了我们的选择**：实时走 DOM/CSS，导出才考虑逐帧。

---

## 4. 落到我们仓库

### 4.1 模块形状

一个 folium 歌词模组（`folium.registries.visualizers.register`），`hostLayers.subtitles = false` 自绘；**不新造播放器**，底图复用 `VideoLayer`。

```
src/components/visualizer/ktv/        # 或作为独立 mod 包
  entry.tsx            # defineVisualizer / mod 注册，order 在 builtin 之后
  KtvLyric.tsx         # 单行：双层 DOM + 逐词 mask，WAAPI 驱动
  ktvSweep.ts          # 纯函数：syllables + 行起止 → 每个词的 keyframes（可单测）
  ktvLayout.ts         # 两行/分页、注音、断行（复用 pretext 测量）
  ktvEffects.ts        # \k 系列四个语义 + 描边/跳字/音符条
  tuning.ts            # 持久化默认值
```

`ktvSweep.ts` 是纯函数（输入 `Line`，输出 `Keyframe[]`），这样「扫色对不对」可以单测，不依赖浏览器——AMLL 那套逻辑的最大问题就是全绑在 DOM 上。

### 4.2 三阶段

| 期 | 内容 | 验收 |
| --- | --- | --- |
| 一 | 双层明暗 + 逐词扫色（WAAPI）+ 两行排版 + 主题/字体跟随 + 静态预览一帧 | 拖进度条/暂停/offset 下扫色位置正确；`npm run test:unit` 覆盖 `ktvSweep` |
| 二 | `\k` 四语义切风格 + 描边/跳字/音符条 + 设置 schema | 设置项进命令面板与外观导入导出 |
| 三 | 素材层：本地视频 / 程序化背景 / 双音轨 /（可选）ASS 导入 | 导出窗口与 OBS 覆盖层渲染一致 |

### 4.3 已知风险

- **字体度量**：逐词 mask 依赖每个词的 `offsetWidth`；字体加载完成前后宽度会变，必须监听 `document.fonts.ready` 后重建 keyframes（AMLL 用 `maskSignature` 做了缓存失效，值得照抄）。
- **静态预览**：`staticMode` 下要能出一帧，意味着 keyframes 必须能在任意 `t` 求值（不能只靠动画播放）。
- **导出**：导出窗口是另一套挂载，WAAPI 在无头渲染里可能不推进，需降级为直接设置 `currentTime`。
- **性能**：一行 20 字 = 20 个动画 + 20 个 mask，加上 `KaraokeStage` 的音高条与背景，低端机上要测；必要时按行懒建（AMLL 也有「活跃窗口外回收副本」的机制）。

---

## 5. 视频素材

### 5.1 GitHub 上的结论：没有

用 GitHub 搜索 API 逐个试过，结果都是「没有素材库仓库」：

| 查询 | 结果 |
| --- | --- |
| `stock footage cc0` | 0 个仓库 |
| `ktv video background` | 0 个 |
| `background video loop` | 250 个，但前列全是 SwiftUI 示例与无关项目列表 |
| `karaoke stars:>300` | 18 个，全是播放器/工具，无一提供素材 |
| `lyrics animation stars:>100` | 1 个，是 Android UI 库 |

原因很实在：几百 GB 的视频不适合 git，且素材的授权状态要逐条留证，社区不会替你背。**唯一接近「库」的是 KaraokeMugen 的 `kara.moe` base**（ODbL / CC-BY-SA 4.0），但它的视频不进仓库、要从其服务器取、内容以日系动画为主，中文流行几乎为零。

### 5.2 合规可用的一手来源

| 来源 | 商用 | 署名 | 能否构建进 App | 备注 |
| --- | --- | --- | --- | --- |
| **Coverr** | 可以 | 不需要（免费 API 层要） | **明文允许**：「Websites, templates, apps」 | 4K MP4，有 AI 生成内容标记；禁止原样转售、禁止 AI 训练 |
| **Pexels** | 可以 | 不需要 | 可以（许可页把「in an app」列为用例） | 不可原样转售、不可在素材站二次分发 |
| **Pixabay** | 可以 | 不需要 | 可以，但禁止 **standalone** 分发（未加创作的原样散播） | 商标/人物肖像需另行注意 |
| Mixkit / Videvo | 混合 | 视条目 | 视条目 | Videvo 部分条目非免费，必须逐条核 |
| KaraokeMugen base | 可以 | 需要 | 可以（CC-BY-SA 4.0 有传染性） | 日系为主；视频另行分发 |

三条红线（三家共通）：**不能把原始文件原样打包散播**（做成「背景合成进 App」是允许的，做成「素材下载页」就不行），**不能用于 AI 训练**，**画面里的商标/人物不随文件授权**。

### 5.3 首选其实是不下载

KTV 观众要的是「有东西在动」而不是「具体某个画面」。为这个需求去背 4K 素材的体积与授权是最差的一笔交易。按性价比排：

1. **程序化背景（首选，零版权零体积）**：我们已有 6 个背景模组（`latent` / `monet` / `nomand` / `sora` / `common` / `url`），加上封面取色与 `audioBands`，足以做出「KTV 包厢味」的流动底。KTV 模组只需要在 `hostLayers.background` 之外加一个「跟拍强度」参数。
2. **用户自带的 MV / 现场视频**：`VideoLayer` 已支持本地文件与 URL、循环、seek 对齐——这就是现成的 KTV MV 通道，且版权在用户身上。
3. **CC0 / 免费素材站按需下载**：`Coverr` 优先（明确允许进 App），用于「节日包厢」「纯色粒子」这类补充。**按需下载而不是内置打包**，避免包体与授权留证成本。
4. **AI 生成循环片段**：零版权争议，风格可控；缺点是同一素材复用率高，需要按主题生成一批。
5. **开源影片（CC-BY，如 Blender 开放电影）**：只适合当测试片源/占位，风格与 KTV 不搭。

### 5.4 若真要建本地素材库的工程约束

- **循环点比画质重要**：短视频（5–15s）首尾帧对齐，否则每圈都跳一下；`VideoLayer` 现在按「播放位置 % 视频长度」对齐，循环点不齐会被放大。
- **编码**：H.264 main + `faststart`，避免 hevc 在部分机器上硬解失败。
- **体积**：1080p 10s ≈ 3–8MB；做成「后台按需下载 + LRU 回收」而不是打包。
- **封面帧**：列表里必须有静态封面，否则滚动时同时解码多个视频会卡。
- **多轨**：真 KTV MV 是双音轨（原唱/伴唱），Chromium 对 MKV/多音轨支持有限；要支持得本地 ffmpeg 抽轨（junyao-ktv 就是服务端抽轨再给浏览器）。这是三期才需要决定的事。

---

## 附录 A：仓库清单

| 仓库 | ★ | 许可 | 更新 | 归类 |
| --- | --- | --- | --- | --- |
| chthollyphile/folia-major | 13683 | AGPL-3.0 | 2026-11-28 | 本仓库 |
| SPlayer-Dev/SPlayer | 7353 | AGPL-3.0 | 2026-06-10 | 应用（逐字/任务栏歌词） |
| ddddxxx/LyricsX | 5261 | MPL-2.0 | 2026-07-22 | 应用（LRCX 逐字格式） |
| jitwxs/163MusicLyrics | 4251 | Apache-2.0 | 2026-11-14 | 时间轴生产 |
| Aegisub/Aegisub | 3382 | BSD 系 | 2025-01-01 | 工具链（`\k` 语法） |
| amll-dev/applemusic-like-lyrics | 2222 | AGPL-3.0 | 2026-11-28 | 渲染实现 |
| chenmozhijin/LDDC | 1908 | GPL-3.0 | 2026-10-16 | 时间轴生产 |
| rzru/nightingale | 1571 | GPL-3.0 | 2026-11-28 | 应用（打分） |
| UltraStar-Deluxe/USDX | 1318 | GPL-2.0 | 2026-11-27 | 游戏（音符条） |
| libass/libass | 1211 | ISC | 2026-11-21 | 渲染语义 |
| vicwomg/pikaraoke | 946 | 未声明 | 2026-11-18 | 播放器 |
| bhj/KaraokeEternal | 935 | ISC | 2026-11-04 | 播放器（CDG） |
| performous/performous | 649 | GPL 系 | 2026-11-26 | 游戏 |
| Seekladoom/Aegisub-Karaoke-Effect-481-Templates | 229 | 未声明 | 2021-09-04 | 特效目录（Lua） |
| ThaUnknown/jassub | 214 | MIT | 2026-11-18 | ASS 渲染（wasm） |
| Trinkle23897/karaoke | 198 | MIT | 2026-11-27 | 全链路出片 |
| nomadkaraoke/karaoke-gen | 192 | MIT | 2026-11-28 | 全链路出片 |
| karaokemugen/karaokemugen-app | 57 | MIT | 2026-11-27 | 曲库（base 为 ODbL/CC-BY-SA） |

## 附录 B：排除项

| 项目 | ★ | 排除理由 |
| --- | --- | --- |
| qier222/YesPlayMusic | 33787 | 行级滚动，无逐字/逐音节，不是 KTV 形态 |
| WXRIW/Lyricify-App | 7426 | 仓库不含源码（`language: null`、无 LICENSE），只有发布页 |
| PixelPlayerHQ/PixelPlayer | 7066 | Android 播放器，歌词为常规逐行高亮 |
| cwuom/NeriPlayer | 4584 | 同上；未发现 KTV 级扫色 |
| harmonoid/harmonoid | 4837 | 同上 |
| m-bain/whisperX 等 | 26115 | ASR / 对齐，属 `karaoke-oss-research.md` 的范围 |
