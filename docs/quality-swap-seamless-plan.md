# 阶段 2 方案：音质换档零重缓冲（双 deck 交叉淡入）

> 状态：已实现（2026-11-28）。对应阶段 1（`Part B` 去掉 bypass 缓存 + 时钟冻结、`Part A` 音质页对齐官方源）之后的最后一块。
>
> 实现落点：`src/services/automix/qualitySwap.ts`（新）、`useAutomixDecks.ts` 的 `runQualitySwap` / `qualitySwap` pin、`automixSession.ts` 的 `adoptActiveDeck`、`createOnlineRecoveryController.ts` 的 `onQualitySwapReady` 回调、`usePlaybackAudioBridge.ts` 的换档交接 src 相等检查、`App.tsx` 编排。单测见 `test/unit/automix/qualitySwap.test.ts` 与 `deckSrc.test.ts`。
>
> 与方案的两处细节差异：`warm()` 实际是空操作，因为 `setQualitySwap(slot)` 已安排了该次 React 提交；音桥的交接标志按 src 精确匹配（而非一个宽泛的时间窗），避免换档后立刻切歌时误跳过新歌的 `load()`。

## 1. 要解决的问题

阶段 1 消除了两处卡顿：

- 取址延迟：`onLxQualityChange` 不再 `bypassMediaCache`，命中缓存快路径约 1ms。
- 歌词跳变：换 src 时的时钟归零/跳回被 `qualitySwitchFreezeUntilRef` 冻结。

**还剩一处固有卡顿没解决**：`recoverOnlinePlaybackSource` 拿到新档 URL 后调用 `setAudioSrc`，渲染层的音频桥在 `audioSrc` 变化时执行 `pause()` + `load()`（`usePlaybackAudioBridge.ts:324-327`）。这一步会：

1. 丢掉当前已经解码、正在播放的音频缓冲；
2. 从零重新下载/解码目标档，即使它是缓存副本也要走一次 `blob:` 的 `load()`；
3. 在 `loadedmetadata` 之前产生一段无声音频空档。

`audio.load()` 是单 audio 元素换源的必然代价——同一个元素不能在保留旧缓冲的同时承载新源。要消除它，必须让**正在出声的元素不换 src**。

## 2. 核心思路：把换档做成一次"无缝 handover"，而不是一次 reload

项目已经有完整的一套"换源但不出声中断"的机制——automix 的双 deck：

- 两个 `<audio>` 元素（deck A / B），抽象成"active deck"（正在听）与"idle deck"（缓冲下一首）。
- `resolveDeckSrc`（`useAutomixDecks.ts:128-143`）决定每个 deck 渲染哪个 src。它的不变量是：**outgoing deck 的 src 字符串在角色切换时不改变**，所以 React 从不碰它的 `src` 属性，播放从不中断。
- 每个 deck 有独立的 Web Audio 增益链（`connectAutomixDeck` 里的 `fade` GainNode），`scheduleCrossfade`（`crossfadeGraph.ts:626`）能按曲线把一个 fade 从 1 降到 0、另一个从 0 升到 1。
- `onActiveDeckChange` 把 `audioRef.current` 指向新 deck（`useAutomixDecks.ts:389-392`），从此歌词时钟、进度条、媒体会话都读新 deck。

换歌（automix blend）已经用这套机制做到了无缝。换档与换歌有三个关键区别，决定了不能复用 `requestTransition` 状态机，只能**另开一条平行的轻量通道**：

| | 换歌 automix blend | 音质换档 |
|---|---|---|
| 队列 | 推进到下一首 | 不动 |
| 歌曲身份/歌词/封面 | 换成下一首的 | 完全不动 |
| 时钟语义 | 两个不同位置交接（outStart / inStart） | 同一位置续播，只换字节 |
| 触发 | 播放到接近曲末 | 用户点音质档 |
| 时长 | 秒级策划 | 越快越好，几百毫秒 |

所以：**复用双 deck 与 gain 淡入的"硬件"，但不进入 automixSession 的 phase 状态机**（`idle/armed/fading`），不动 `tailSrc`/`warmSrc`/`transitionDisplay`/`advanceTrack`。换档自己管理一次短生命周期的交接。

## 3. 端到端时序

设当前 active deck 为 A，正在播 `src_old` 的 3:12，用户点"无损"。

1. **取址**：`onLxQualityChange` 照旧 `setAudioQuality` + `recoverOnlinePlaybackSource`（`force:true`、不 bypass 缓存、带 `audioQualityOverride`）。但 recovery **不再直接 `setAudioSrc`**，而是把结果交给新的换档通道。
2. **预热 idle deck**：把新档 `src_new` 写到 idle deck B 的 `src`（通过新状态 `qualitySwapSrc` + `resolveDeckSrc` 的一个新分支），B 开始缓冲。`preload="auto"` 已设（`App.tsx:2516`）。
3. **等就绪**：监听 B 的 `canplay` / `canplaythrough`（带超时兜底，比如 3s）。此时 B 静音（它的 `fade` gain = 0）。
4. **时钟对齐**：把 B 的 `currentTime` 设为 A 此刻的 `currentTime`（切档是同一位置续播，不能用 `inStart` 那套）。用 `readyState>=1` 后再写，与 `seekTo`（`automixSession.ts:257`）同样的防御。
5. **交叉淡入**：`scheduleCrossfade(context, A.fade, B.fade, SWAP_SEC)`，`SWAP_SEC` 取 0.15–0.3s（比换歌短得多）。A 的淡出与 B 的淡入在音频线程按曲线走，主线程不阻塞。
6. **交接**：淡入完成后（定时器或 B 的 gain 到顶），把 `audioRef.current` 指向 B、`setActiveDeck('B')`。从此歌词/进度读 B——B 的位置就是第 4 步对齐的位置 + 淡入时长，连续。
7. **收尾**：A 淡出后 `pause()` 并清空它的 src 渲染（回到 `tailSrc=null` 的普通状态），但**不 harvest、不写媒体缓存**（同一个缓存副本，写它无意义），复位 `qualitySwapSrc`。
8. **失败回退**：任一步失败（缓冲超时、B error、没有 Web Audio graph），放弃无缝路径，回退到阶段 1 的行为（`setAudioSrc` + 时钟冻结），保证功能可用。

全程 A 的 `src` 字符串没变，`audioSrc` store 在交接瞬间才从 `src_old` 改成 `src_new` 且正好等于 B 已缓冲的字符串——音频桥的 `pause()+load()` effect 此时作用在 B 上，而 B 的 `getAttribute('src') === audioSrc`（音桥 effect 里有这个相等检查，见 `usePlaybackAudioBridge.ts:345` 的同款逻辑），不会触发新的 load。

## 4. 需要改的代码（按文件）

| 文件 | 改动 |
|---|---|
| `src/services/automix/useAutomixDecks.ts` | `DeckSrcInput` 加 `qualitySwapSrc`；`resolveDeckSrc` 加分支：idle deck 在换档期间渲染它；暴露 `beginQualitySwap` / `finishQualitySwap` / `abortQualitySwap`，内部持有"换档中"ref 与 `qualitySwapSrc` state |
| `src/services/automix/qualitySwap.ts`（新） | 纯逻辑控制器（可单测）：接收 active/idle element、两条 chain、目标 src、当前位置、context，编排第 3–7 步；含超时与失败回退；返回 Promise |
| `src/components/app/playback/restore/createOnlineRecoveryController.ts` | 增加回调 `onQualitySwapReady(result)`：拿到地址后交给换档控制器而不是直接 `setAudioSrc`；保留 `setAudioSrc` 作为回退路径 |
| `src/App.tsx` | `onLxQualityChange` 接入换档控制器；把 `qualitySwapSrc` 接进 `useAutomixDecks` 与 `renderAudioDeck`；`loadedmetadata` 的冻结逻辑保留为回退路径 |
| `src/components/app/playback/bridges/usePlaybackAudioBridge.ts` | 确认换档交接时 `audioSrc` 变化不会误触发 `pause()+load()`——依赖已有的 src 相等检查；必要时加一个"换档交接中"的短标志 |

不碰：`automixSession.ts` 的状态机、队列推进、媒体缓存写入、`transitionDisplay`。这是方案成立的前提——换档与换歌彻底隔离。

## 5. 与现有"时钟冻结"（阶段 1）的关系

阶段 1 的 `clockFrozenForQualitySwitch` 是为"单元素 reload 导致时钟归零"设计的兜底。阶段 2 走双 deck 后，主路径不再有归零事件，冻结不会触发（recovery 不再走 `setAudioSrc` 的即时路径）。保留它用于失败回退，二者不冲突：`freezeClockOnSwap` 只在回退分支设置。

## 6. 风险与对策

1. **两个 deck 抢用**：automix blend 与换档同时发生（用户在曲末切音质）。对策：换档开始时检查 `session.getPhase() !== 'idle'` 则拒绝无缝换档、走回退；换档进行中锁定 automix 的 `checkTransitionPoint` 不 arm（复用现有 `isEnabled` 门或加一个换档门）。
2. **`createMediaElementSource` 的单元素约束**：同一元素只能创建一次 source，现有 `connectDecks` 已经处理（有 chain 就跳过）。换档不新建元素，安全。
3. **ReplayGain / 音量平衡**：换档后 active chain 从 A 变 B，B 的 trim/replayGain 需要按新档的 gain 设置。对策：交接时复用 `getActiveChain` 那条路径重新 apply 一次 replayGain（`applyOnlineAudioSourceMetadata` 已经把 gain 写进 song）。
4. **非 Web Audio 环境**（无 graph、HiFi/mpv 路由）：`scheduleCrossfade` 无 context 可用。对策：换档控制器在拿不到 context 或 chain 时直接回退到阶段 1 路径。HiFi 路由本来就走 mpv，不在本方案范围。
5. **歌词动画仍在淡入期读 B**：第 4 步已把 B 对齐到 A 的位置，第 6 步才切 `audioRef`；淡入期结束前歌词仍读 A，交接后读 B，位置连续。阶段 1 的冻结在交接瞬间可能仍有几毫秒残留，实测调整。
6. **blob URL 生命周期**：新档如果是缓存副本会 mint 一个 blob URL，换档结束/回退时要正确 `revokeObjectURL` 旧的，避免泄漏。沿用 recovery 里 `blobUrlRef` 的既有逻辑。

## 7. 验收标准

- **主观**：播放洛雪音源歌曲任意位置点音质档，听不到任何空档/咔哒，歌词动画不跳、不卡；与探索页官方源切档手感一致。
- **客观（CDP 实测）**：
  - 换档全过程 active deck 元素的 `src` 属性字符串在未交接前不变；
  - `currentTime` 在换档前后连续（误差 < 0.2s，即淡入时长内）；
  - `performance` 打点：从点击到 B 开始出声 < 1s（缓存命中 < 300ms）；
  - 无 `audio.load()` 发生在原 active deck 上（可在 `load` 事件打点计数验证）。
- **回归**：单测覆盖控制器的成功/缓冲超时/B error/无 context 四条路径；`npm run typecheck`、`npm run test:unit`、`npm run dedicatus` 通过；现有 automix 换歌行为不变。

## 8. 排期建议

1. 新建 `qualitySwap.ts` 控制器 + 单测（纯逻辑，无 UI 风险）。
2. 接 `useAutomixDecks` 的 `qualitySwapSrc` 分支与三个入口方法。
3. 接 recovery 的回调 + App 的编排 + 音桥的 src 相等检查确认。
4. CDP 真机实测主路径与失败回退，调 `SWAP_SEC`。
5. 独立子代理审查时序与资源释放（按 `development-workflow`，完整功能收尾做一次）。
