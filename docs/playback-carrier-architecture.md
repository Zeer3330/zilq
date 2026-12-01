# 播放的「身份 / 出声 / 载体」：现状盘点、问题与统一方案

> 目的：把「洛雪音源的无感换载体」和「官方源包装」这两件事在各场景里的走法摆到一起看，
> 找出重复实现与口径不一致，给出一个可以逐步落地的统一接口，而不是继续在调用点分叉。
>
> 相关代码：`src/utils/appPlaybackGuards.ts`、`src/services/onlineMusic/songCarrier.ts`、
> `songCounterparts.ts`、`lxOfficialLyrics.ts`、`officialSongInfo.ts`、
> `songAvailability.ts`、`failure/onlineFailureCase.ts`、
> `src/components/app/playback/start/usePlaybackQueueController.ts`、`src/App.tsx`、
> `src/services/prefetchService.ts`、`src/stores/useSongDownloadStore.ts`、
> `sources/lxmusic/client/lxCounterparts.ts`。

---

## 0. 本次改动带来的现状（先对齐已完成的部分）

| 改动 | 落点 | 现在的行为 |
| --- | --- | --- |
| 洛雪有失败分类 | `sources/lxmusic/client/lxFailure.ts` + `lxProvider.describeFailure` | 「洛雪 播放失败 / 未知错误」不再出现，落到 `no-audio` / `not-configured` / `unreachable` |
| 受限歌自动换载体 | `usePlaybackQueueController.presentUnplayableSong` + `carrierMayHelp` | 8 类「歌曲级」失败（下架/没音频/播不动/非公开/需订阅/需购买/需权益/限区）都会先找载体 |
| 换载体不回头 | `SongCarrierOptions.exclude` + `carrierTrail` | 已试过的音源逐个排掉；全失败时用「歌自己那家的失败」说话，不再打转 |
| 官方源切档实时生效 | `App.onOnlineQualityChange` | 所有在线歌切档 = 重新取址 + 双 deck 原位续播；切档受限时自动换载体再要同一档 |
| 音质页不再塌缩 | `AccountTab`（pending / landed / 偏好三级点亮 + 档位表按能力给） | 切一次档不会把档位表缩成一档再异步长回来 |
| 预取按出声方取址 | `prefetchService`（`audioUrlProvider`） | 载体开着时不会把身份方的地址当成出声方的地址用 |

**实测（2026-11-28，调试版 + CDP）**：网易云歌《再等冬天(Memories)》播放中切「无损 → Hi-Res」：

- 第 1 秒：旧 deck `m701.music.126.net` @142.8s 继续出声，新 deck `m801.music.126.net` @142.7s 已在后台缓冲；
- 第 2 秒：旧 deck 交出，新 deck @143.9s 接上（进度连续，没有回 0、没有静音）；
- 下拉点亮立刻是 `Hi-Res`，并且**选项仍是 4 档**（标准/极高/无损/Hi-Res），没有塌缩；
- 主进程日志出现 `song/url/v1?id=1927693793&level=hires`，说明是真的回源取了新档，不是命中缓存。

---

## 1. 三个概念（现在只活在注释里，没有统一的类型）

- **身份（identity）**：用户看到、收藏、进历史、进队列、上报的那首歌。由 `getPlaybackSourceRef(song)`
  决定，`getPlaybackSongKey()` = `online:<providerId>:<mediaId>`。
- **出声（sounding）**：真正产出音频字节的音源。`isAudioFromProvider(song, id)` 是唯一的判断入口。
- **载体（carrier）**：`song.playbackVia.song`——身份是 A 家的歌，字节由 B 家的同名同曲提供。
  `withAudioCarrier` / `getAudioCarrier` / `withoutAudioCarrier` 三个原语，语义干净。

模型本身是对的，问题不在模型，而在**「谁来决定身份是谁、出声是谁」这件事有五处各自为政的实现**。

---

## 2. 场景清单：同一件事现在有五条路

### 2.1 洛雪歌 → 官方身份（「包装」）

`usePlaybackQueueController.ts:608-621`，条件三连：

```ts
getOnlineProviderIdForSong(song) === 'lxmusic'      // 歌本身是洛雪
&& !getAudioCarrier(song)                            // 还没挂载体
&& official.providerId !== activeProviderId          // 平台标签 ≠ 当前登录平台
```

命中就 `withAudioCarrier(official.song, song)`，把队列里原 key 的那一条换掉，然后**再调一次
`playSong` 递归进入**。

问题：

1. **身份随登录状态漂移。** 平台标签等于当前登录平台时不包装，歌的身份就是 `online:lxmusic:kg:xxx`；
   用户在设置里把当前平台换成酷狗，同一首歌再播一次就变成 `online:kugou:xxx`。
   同一个文件在红心/历史/歌单里因此可能有两把 key——这就是「身份分裂」。
2. **递归复用 `playSong`。** `beforePlayHook`（模组的 beforePlay 钩子）在包装前已经跑过一次，
   包装后重新进入会**再跑一次**；`noteQueueStart`、`wholeQueueWrites` 之类的计数也各读一次。
   现在是「碰巧没出事」，不是设计。
3. **包装只发生在播放这一层。** 搜索结果页、歌单页、队列渲染读到的仍是洛雪身份；
   用户在列表里点的红心、看到的平台角标，和进了播放页之后的不一定是同一个身份。
4. **同平台音源仍是洛雪身份**，但音质页四档、歌词走脚本——这三件事各自独立判断，很容易对不上。

### 2.2 受限歌自动换载体（播放失败）

`presentUnplayableSong`（`:818-906`）。三条入口共用它：`isSongUnavailable`（预先知道下架）、
加载结果分支（`carrierMayHelp(shown)`）、`catch` 分支。

它有 `carrierTrail`（`PlaybackNavigationOptions`）把「试过谁」和「歌自己那家的失败」带进下一次播放，
所以能一路往下排，最后用 `identityFailure ?? shown` 说话。这是目前最完整的一条。

### 2.3 手动「改由其它音源播放」（命令面板）

`components/command-palette/commands/playbackCommands.ts:48-77`：

```ts
const carrier = await resolveSongCarrier(song);   // 没有 exclude、没有 trail
```

后果：**每次点都拿到第一个候选**。如果第一家能给出「对应歌」但放不出来（很常见：给了地址，
播放时才 110/404），用户点第二次还是同一家，看起来「这个命令坏了」。

### 2.4 切档受限自动换载体

`App.tsx:736-765`：`carrierMayHelp(failure)` → `resolveSongCarrier(song, { exclude: 当前载体 })` →
`switchAt(carrier.song)` 成功后才写回 `currentSong` / 队列。

要点是对的（只在落地后写回），但它：

- **不带 trail**：换到的那家也放不出来时不会再试第三家；
- **只写队列里已存在的那一项**（`replacePlaybackSongWhereQueued`），这次换载体不会被记住，
  下一次播放又要从「身份方」重新失败一遍。

### 2.5 下载时的载体

`useSongDownloadStore.resolveDownloadCarrier`（`:157-170`）：**只认洛雪**

```ts
if (!carrier || carrier.sourceId !== 'lxmusic') return null;
```

播放侧的候选是「任何声明了 `counterpartSources` 的音源」，下载侧是「只有洛雪」。
这个差异有理由（下载要直链、要能落盘），但**只写在实现里，没有写在任何契约里**，
下一个人加音源时不会知道。

### 2.6 与载体正交、但共用「official」这个词的三件事

| 用途 | 入口 | 平台映射表 |
| --- | --- | --- |
| 音频换源（载体） | `songCarrier.ts` | 由音源自己声明 `counterpartSources`，无宿主表 |
| 歌词路由 | `lxOfficialLyrics.officialLyricsSongOf` | `LX_PLATFORM_TO_PROVIDER`（`kg/tx/wy → kugou/qq/netease`）+ `NATIVE_ID_SHAPE` |
| 下载元信息 | `officialSongInfo.officialSongOf` | `OFFICIAL_PROVIDER_BY_PLATFORM`（同样是 `kg/tx/wy → kugou/qq/netease`） |

外加音源侧还有一份反向表：`sources/lxmusic/client/lxCounterparts.ts:12` 的 `LX_PLATFORM_OF_SOURCE`
（`kugou → kg`）。

**同一条「洛雪平台键 ↔ 内置音源 id」的对应关系，现在有四份、两种方向**：
其中两份还各自维护了 nativeId 的形状校验（只有 `lxOfficialLyrics` 有）。

---

## 3. 判断口径的三套半

「这首歌现在能不能放、要不要换个来源」有三套互不相同的判断，各自被不同调用点使用：

| 判断 | 出处 | 形态 | 谁在用 |
| --- | --- | --- | --- |
| `isSongUnavailable` | `songAvailability.ts` | 音源 `playback.getAvailability(song)` 的 `state === 'unavailable'` | 列表角标、播放前预检、`isSongShownUnplayable` |
| `carrierMayHelp` | `failure/onlineFailureCase.ts` | `OnlineFailure['case']` 属于 8 个集合之一 | 播放失败、切档失败 |
| `SongCounterpartsUnavailable` | `songCounterparts.ts` | `not-registered / switched-off / not-configured / unsupported` | 载体能不能被问 |
| （半套）`canPlaySong` / `canPlayExternally` | `omni` | 布尔 | 外部播放器路径 |

这四套各自都对，但**没有一句话能回答「这首歌现在应该由谁出声」**。于是每个新场景都要重新组合一遍。

---

## 4. 统一方案

### 4.1 一个入口，一个产物

```ts
// src/services/onlineMusic/playbackPlan.ts（新）

export type PlaybackIntent =
    | { kind: 'play'; carrierTrail?: CarrierTrail }        // 开播（含队列推进、自动连播）
    | { kind: 'quality'; quality: AudioQualityPreference } // 原位换档
    | { kind: 'manual-carrier' }                           // 命令面板「改由其它音源播放」
    | { kind: 'download' }                                 // 下载
    | { kind: 'prefetch' };                                // 预取下一首

export interface PlaybackCandidate {
    /** 身份方/载体方/换版本，三选一。 */
    role: 'identity' | 'carrier' | 'replacement';
    song: SongResult;          // 已挂好载体（role==='carrier' 时）
    sourceId: OnlineProviderId;
}

export interface PlaybackPlan {
    /** 推荐先试的候选链，按顺序；空 = 没有可试的（本地歌、舞台、外部播放器）。 */
    candidates: PlaybackCandidate[];
    /** 这次为什么不能按身份方放：给最终提示用，载体失败不进这里。 */
    identityFailure: OnlineFailure | null;
    /** 拒绝理由汇总，供日志与「信号链路」面板展示。 */
    refusals: Array<{ sourceId: string; failure: OnlineFailure }>;
}

export function planPlayback(song: SongResult, intent: PlaybackIntent): PlaybackPlan;
```

**关键约束：`planPlayback` 不联网、不 await。** 它只做「已经知道的事实 + 已经声明的能力」的合成，
和现在 `listSongCarrierSources` 一样能同步调用（命令面板的 `isAvailable` 依赖这一点）。
真正的取地址仍然由播放控制器按 `candidates` 逐条尝试。

这样五个入口变成同一个调用：

```ts
const plan = planPlayback(song, { kind: 'quality', quality });
for (const candidate of plan.candidates) { /* 试；失败就把 failure 记进 refusals，继续 */ }
// 全都失败 → presentOnlineFailure(plan.identityFailure ?? lastRefusal)
```

### 4.2 把 trail 从「播放选项」挪到「歌本身」

现在 `carrierTrail` 只能是 `PlaybackNavigationOptions` 的字段，所以只有 `playSong` 这条路能带上它；
命令面板和切档那条路天然拿不到。

建议：`playbackVia` 已经是歌自己的字段，加一个同级、**不进身份**的旁注：

```ts
interface SongResult {
    playbackVia?: { song: SongResult };
    /** 这次「这首歌该由谁出声」已经试过谁；不参与身份，不进红心/历史/歌单。 */
    carrierTried?: readonly OnlineProviderId[];
}
```

`withAudioCarrier` 顺手把被替换的那家记进 `carrierTried`；`withoutAudioCarrier` 清掉它。
于是「切档时换到谁、失败了下一个是谁」和「播放失败时换到谁」用的是同一份记录，
不需要在每一层再传一个选项。

> 代价：`SongResult` 多一个可选字段，持久化时要么忽略它，要么只在本次会话内存里存在
> （`carrierTried` 本来也没有跨会话意义，持久层过滤掉即可）。

### 4.3 一张平台表，四份实现合并

新建 `src/services/onlineMusic/songPlatforms.ts`（宿主侧），音源侧继续用它自己的：

```ts
export interface SongPlatform {
    /** 洛雪 id 前缀：kg / tx / wy。 */
    key: string;
    providerId: OnlineProviderId;
    nativeId: RegExp;
}

export const SONG_PLATFORMS: readonly SongPlatform[] = [/* kg/tx/wy */];
export const platformOfLxSong = (song: SongResult): SongPlatform | null;
export const officialSongOf = (song: SongResult): SongResult | null;  // 现有 officialLyricsSongOf 的宿主版
export const platformKeyOfProvider = (providerId: OnlineProviderId): string | null;
```

- `lxOfficialLyrics.officialLyricsSongOf` → 改为 `officialSongOf` 的薄封装（保留旧名一段时间）；
- `officialSongInfo.officialSongOf` → 直接用 `platformOfLxSong` + `omni.getSongDetail`；
- `sources/lxmusic/client/lxCounterparts.ts` 的反向表**保留在音源侧**（它是音源自己的能力声明，
  不该由宿主反向依赖），但要加一条测试断言两边一致——`test/unit/dedicatus/contracts/` 已经有这类契约测试的先例。

### 4.4 包装从 `playSong` 里搬出来，搬到计划里

把「洛雪歌要不要包装」变成 `planPlayback` 的第一件事，而不是 `playSong` 内部的一次递归：

```ts
planPlayback(lxSong, { kind: 'play' }) =>
  candidates = [
    { role: 'identity', song: officialSongOf(lxSong) ?? lxSong },   // 身份：官方（若可映射）
    { role: 'carrier',  song: withAudioCarrier(official, lxSong) },  // 出声：洛雪
  ]
```

这样：

- `playSong` 不再自己调自己（`beforePlayHook`、队列写入计数都只跑一次）；
- 列表页/歌单页可以用同一个函数问「这首歌的身份应该显示成谁」，不必等到播放；
- 「同平台不包装」的规则从 `official.providerId !== activeProviderId` 变成计划里的一句显式策略，
  **建议同时改成「只要官方源能精确映射就包装」**，以消掉身份分裂（见 4.5 的风险提示）。

### 4.5 失败与降级的统一表述

已经有的东西不要推翻，只补一条规则：

> **提示语永远说身份方那次失败；载体失败只进日志和「信号链路」面板。**

现在播放失败链路做到了（`identityFailure ?? shown`），切档链路没有，命令链路根本没有。
统一后由 `PlaybackPlan.identityFailure` 一个字段承载。

### 4.6 音质切口径

`omni.getAudioQualityLevels(providerId)` 返回的是「这家理论上能给几档」，`resolveAudioQuality`
是「这首歌实际落到哪一档」。切档的现实是：

- **档位表按出声方的能力给**（现在 `AccountTab` 的 `viaLx ? LX_FALLBACK_QUALITIES : ...` 就是这个意思），
  所以切档不会让表缩水——这一点已经修好，方案里只是把它固化成
  `planPlayback(song, {kind:'quality'})` 里的一个字段：`qualityLevels: AudioQualityPreference[]`。
- 换档失败的降级（酷狗静默降档、洛雪 main 退档）由 `levelOfAudioSource` 实测，**不要**用偏好值反推。

---

## 5. 分阶段落地

**P0（不动架构，先止血）** — 约一天

1. `playbackCommands` 的换源命令带上 `carrierTried`（先用一个模块级 `WeakMap<SongResult, Set<string>>`
   代替 4.2，避免动 `SongResult` 类型）：连点第二次会换到下一家。
2. `App.onOnlineQualityChange` 的换载体分支：成功后把 `carrier.song` 的 `carrierTried`
   带上（同上），失败时继续找下一家（`exclude: [...tried, 刚失败的这家]`）。
3. 下载侧 `resolveDownloadCarrier` 里「只认洛雪」的规则补一句注释 + 一条测试，
   说明它是**产品决定**而不是遗漏。

**P1（统一接口）** — 约两到三天

4. 新建 `songPlatforms.ts`，把三处平台映射收进来；`lxOfficialLyrics` / `officialSongInfo` 改成调用它；
   加一条契约测试断言与 `sources/lxmusic/client/lxCounterparts.ts` 一致。
5. 新建 `playbackPlan.ts`，先实现 `kind: 'manual-carrier'` 与 `kind: 'download'` 两个最独立的意图，
   命令面板与下载仓库切过去（这两个不碰播放主流程，风险最低）。
6. 播放失败链路 `presentUnplayableSong` 内部改成「调 `planPlayback` → 按候选链试」，
   行为不变，只是把已有的 `carrierTrail` 逻辑挪进去。

**P2（包装上移，消掉身份分裂）** — 需要一次产品确认

7. `playSong` 去掉递归包装，改为 `planPlayback(song, {kind:'play'})` 的首个候选即**已包装**的歌；
   `beforePlayHook` 只跑一次。
8. 包装条件从「平台标签 ≠ 当前登录平台」改成「官方源能精确映射就包装」。
   **风险**：同一首歌的旧记录（`online:lxmusic:kg:xxx`）会与新记录（`online:kugou:xxx`）并存，
   红心需要迁移（`getUnifiedLikeKeys` 已有「认两个键」的机制，可参考 `likeIdentityRef` 的做法）。
   建议给洛雪歌写一条 `likeIdentityRef` 指向官方身份，而不是一次性迁移全部历史。
9. 列表/歌单页读身份时走同一个 `officialSongOf`，让「哪一家」在所有界面一致。

---

## 6. 回归清单（每一步都要跑）

- `npx vitest run -c vitest.config.ts test/unit/playback/onlinePlaybackStop.test.ts`
  （换载体的正反两组：平台拒绝 → 另一家出声；都没成 → 说的是歌自己的拒绝）
- `test/unit/onlineMusic/songCarrier.test.ts`（exclude / 跳过指定音源）
- `test/unit/onlineMusic/onlineFailureCase.test.ts`（`carrierMayHelp` 的正反集合）
- `test/unit/playback/currentSongRestoreRoutes.test.ts`（恢复链路 recovered/level）
- `npx tsc --noEmit`、`node dev/sources/typecheck.mjs`
- 真机（CDP 9223）：
  - 网易云/酷狗歌切档 → 进度连续、档位表不缩水（本次已验，见第 0 节）；
  - 受限歌开播 → 自动换载体，提示的是「需要购买/已下架」而不是「未知错误」；
  - 命令面板「改由其它音源播放」连点两次 → 第二次换到下一家（P0 之后）。

---

## 7. 一句话结论

模型（身份 + 载体）是对的，**问题是「决定权」散在五个调用点，且没有一份共享的「试过谁」记录**。
最小可行的统一是：一张平台表（`songPlatforms`）+ 一个同步的计划函数（`planPlayback`）+
歌自己身上的「试过谁」（P0 先放进一张按播放键的短期记录里）。

---

## 8. 落地情况（2026-11-28，P0/P1/P2 已做完）

### 8.1 与上面方案的差异（做的时候改了主意的地方）

| 方案里写的 | 实际做的 | 为什么 |
| --- | --- | --- |
| 把 `carrierTried` 加到 `SongResult` 上 | `src/services/onlineMusic/carrierTried.ts`：按**播放键**记的短期记录（上限 64 首，成功出声即清） | 队列里的歌会被复制、`replacePlaybackSong*` 会换对象，按对象记会丢；改 `SongResult` 又要动持久层与一票构造点，收益不值 |
| `planPlayback` 产出带 `song` 的候选链对象 | `planPlayback` 产出「身份 + 出声方 + 能问哪几家」，换算仍由 `resolveSongCarrier` 依次去问 | 换算必须联网，而命令面板的可用性判断要同步；把两件事分开，同步的那半才能复用 |
| 平台表放 `songPlatforms.ts` | 表放 `src/utils/songPlatformTable.ts`（纯数据），`songPlatforms.ts` 只加「按一首歌」的那层 | 播放守卫（红心别名）也要读这张表，让它反过来 import services 会成环 |
| 包装条件改成「能映射就包装」并给洛雪歌写 `likeIdentityRef` | 条件改了；**不写** `likeIdentityRef`，改由 `getUnifiedLikeKeys` 直接推出另一边的键 | 写 `likeIdentityRef` 会把红心写回洛雪（洛雪没账号，只好进 Folia），等于把「红心进平台账号」这条能力弄丢；推出别名则是读的时候两边都认，写还是写自己 |

### 8.2 现在这些事只有一个入口

- `planPlayback(song, intent)`：播放 / 换档 / 手动换源 / 下载 / 预取 五种意图，回答「身份是谁、出声是谁、还能问谁」。
  命令面板的可用性判断、下载的「只走洛雪」、以及 playback 的包装都读它。
- `resolveSongCarrier(song, { exclude, only })`：真正去问；`exclude` 是硬排除，`only` 是用途白名单，
  以前试过没成的（`carrierTried`）自动跳过，全都试过一遍就从头再来（不会答「没有」）。
- `officialIdentityOf` / `lxPlatformOf`：洛雪歌 → 官方身份的唯一换算处，歌词、下载信息、包装共用。
- 包装在 `playSong` 的最开头（beforePlay 钩子之前）完成，**不再递归调自己**：一次播放只跑一次钩子、只写一次队列。

### 8.3 验证

- `npx tsc --noEmit`、`node dev/sources/typecheck.mjs` 通过。
- 单测：`songCarrier` 12 例（新增「试过就换下一家」「记录不让入口消失」）、`songPlatforms` 4 例（含与音源侧反向表的契约）、
  `playbackPlan` 6 例（含包装与下载白名单）、`likeIdentityAliases` 3 例、`onlinePlaybackStop` 86 例全过。
- 真机（CDP 9223）：
  - 网易云歌切「标准 → 无损」：新 deck 从旧 deck 的 48.7s 接到 49.1s，旧 deck 静音，档位表仍是四档，日志 `level=lossless`；
  - 页内跑真实模块：`planPlayback(lxSong,'play')` → 身份 `kugou`、`id` 换成本平台的 hash、载体 `kg:<hash>`、出声 `lxmusic`；
    网易云歌的 `carrierSources` 仍是 `['lxmusic']`（换算到 `wy:<id>`），下载意图只给洛雪，Spotify 歌给空。
- 既有失败（与本次无关）：`omniArchitecture`（platformNamePlaces 基线早已与现状不符）、
  `onlineFailureTexts`（期望「请重启 Folia」）、`playerPanelLikedState`、`unifiedSongLike`（红心 WIP 的断言与实现不一致）。
