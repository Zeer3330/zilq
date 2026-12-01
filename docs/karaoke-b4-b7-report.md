# K 歌 B4–B7 实施报告

对应 `docs/karaoke-implementation-plan.md` 的 P2-1、P2-2、P2-5、P2-6、P2-7、P3-1、P3-2、P3-3。
另一个 agent 同时在做 B1–B3，本报告只覆盖 B4–B7；所有落点都是小片段改动，避免覆盖对方在飞的编辑。

## 一、按项落地

| 计划项 | 内容 | 主要落点 |
| --- | --- | --- |
| P2-1 自动对齐 | 人声/原唱包络互相关估整曲偏移（±600 ms），再逐行细搜残差（±150 ms，行内 ≥250 ms、峰需高出基线 0.05、偏移 ≥5 ms 才收），偏移写回 `delayMs` + `alignOffsets`，成品两条轨按「整曲 + 逐句」叠加重算块起点 | `src/karaoke/record/autoAlign.ts`、`vocalTimeline.ts`（`lineOffsets`/`lineShiftAt`）、`karaokeRecorder.ts`（`estimateAlign`、`capturedVocal` 取参考）、`stemMixerPlayer.ts`/`mixBacking.ts`（`capturedVocal`/`renderCapturedVocal`）、`KaraokeStage.tsx` 结算页「自动对齐」行 |
| P2-2 音符谱/逐字对齐 | `segmentNotes`（清音率、能量门限、空洞合并、最短 60 ms）切音，`alignCharsToNotes` 用 DTW 把字对到音上、同音多字按原时长比例摊开；结果按曲目 `karaoke_notes_v1_<key>` 缓存，评分与逐字高亮改用音符谱 | `src/karaoke/lyricAlign.ts`、`noteScoreRun.ts`、`services/analysis/beatGridKeys.ts`、`cacheRepository.ts`、`KaraokeStage.tsx` |
| P2-5 智能伴唱 | 状态机：偏离 ≥60 音分持续 300 ms 进、回到 40 音分内 500 ms 出、最短保持 800 ms；手动开原唱即让路；100 ms tick 里按最近一帧音高做决策，只在目标变化时改推子 | `src/karaoke/smartGuide.ts`、`karaokeSettingsStore.ts`、`KaraokeStage.tsx`、命令 `karaoke-smart-guide-toggle` |
| P2-6 音效 preset | 五档（studio/theater/stairwell/retro/electric）各自一档人声链 + 混响干湿比例；湿声按 `presetId:reverb` 缓存，切档不重算 | `src/karaoke/presets/*`、`reverb.ts`（`wetScale`）、`mixStems.ts`、`karaokeRecorder.ts`、命令 `karaoke-vocal-preset` |
| P2-7 打分维度 | 五维：音准 0.45、节奏 0.25、完整度 0.10、气息 0.10、技巧（颤音 0.7 + 动态 0.3）0.10；结算页加 148 px 五边形雷达 | `src/karaoke/scoring.ts`、`karaokeTake.ts`（`breath`/`technique`）、`KaraokeStage.tsx` |
| P3-1 修音 | 按音符谱给每段目标音高，段内重采样移调、尾部最多 40 ms 交叉回原声；>200 音分不动、<8 音分不动、强度 0 直接复制、可逐句勾选排除 | `src/karaoke/record/pitchCorrect.ts`、`karaokeRecorder.ts`（`prepareStems` 的 `correction`）、`KaraokeStage.tsx` 修音滑杆/勾选/应用 |
| P3-2 MV 与多格式导出 | 音频导出 WAV/FLAC/MP3/M4A（主进程落盘后 ffmpeg 转码 + 大小与解码校验，缺 ffmpeg 报 `FFMPEG_MISSING`）；MV 用 canvas + `MediaRecorder` 录 1280×720/30 fps 的 WebM，音轨并进同一路流，走仓库既有视频导出通道写盘 | `electron/karaokeExport.cjs`、`main.cjs`、`preload.cjs`、`vite-env.d.ts`、`src/karaoke/mv/mvComposer.ts`、`mvRecorder.ts`、`KaraokeStage.tsx` |
| P3-3 native 条件项 | **未触发**：触发条件是 B3（P1-3）实测报告里的结论，本轮拿不到，故未立项、无代码改动 | — |

## 二、偏差（相对计划原文）

1. **preset 命令未做成 picker surface**：命令面板没有 karaoke 的 surface context，舞台里也取不到 `CustomSelect` 需要的 theme，实际做成「命令循环切档 + 结算页分段按钮」。
2. **修音不是 PSOLA 类**：纯 OLA / PSOLA 式颗粒 / WSOLA 三版都被正弦测试证伪（音高偏差 40–145 音分、甚至反向），最终采用规则版「段内重采样 + 尾部交叉」，代价是段尾回到原音高。另：项目 `detectPitch` 对纯正弦有约 +1.45 半音系统偏差，涉及绝对音高的测试一律改成「同检测器对比」，不断言绝对 MIDI。
3. **MV 不新增主进程视频代码**：复用既有 `video-export-*` 通道，只新增一个音频导出 IPC。

## 三、验证结果

| 检查 | 结果 |
| --- | --- |
| `npx tsc --noEmit` | 0 错误 |
| `npx vitest run test/unit/karaoke test/unit/stemMixer` | 31 文件 / 210 用例全通过（含新增 8 个测试文件的 39 条用例） |
| `npm run dedicatus` | 新问题 0 条（基线内 33 条） |
| ESLint（对本次触碰的每个文件单独跑） | 无遗留问题；`dev/dedicatus/ipcChannels.mjs` 已登记 `karaoke-export-take`（D605） |
| 全量 `npm run test:unit` | 26 条失败，全部在 karaoke 之外（见下） |

全量失败与本次范围无关，逐类列出给对应负责人：

- `command-palette/*`、`library/*`、`ponder/*` 等 20 余个套件：`localStorage is not defined`。链条是 `commands/index.ts` 新加的 `transfersCommands` → `useSongDownloadStore` → `useLibraryStore` → `navidromeService.isNavidromeEnabled()` 直接读 `localStorage`；node 环境下没有这个全局。
- `test/unit/i18n/vietnameseLocale.test.ts` 2 条：vi 缺 `karaoke.calibrate*`、`karaoke.monitor*`、`karaoke.denoise_*`、`karaoke.inputHealth_*`、`runtimeHealth.*Failed` 等键（本轮的键已四份齐全）。
- `test/unit/dedicatus/contracts/ipc.test.ts` 1 条：登记表里的 `runtime-health-progress` 在 worklet 里只用于 `event.sender.send`，没有对应的 `ipcMain.handle`。
- `test/unit/dedicatus/contracts/storageKeys.test.ts` 1 条：`folia_karaoke_latency_calibration`、`folia_karaoke_monitor_*` 已登记但当前代码里没有同名键。
- 另有 `modSignature`、`mod-system/foliumApiDocs`、`hifi/hifiLocaleText`、`linuxDesktopIntegration`、`unifiedSongLike`、`omniArchitecture`、`onlineFailureTexts` 等各 1 条，均与本轮改动无关。

顺带修掉的两处（阻塞了测试，属相邻代码）：

- `test/unit/stemMixer/stemMixerWorklet.test.ts`：worklet 已按 2 路输出（第二路给 K 歌录制旁路）创建、并在处理里读 `currentFrame` 全局，测试仍按 1 路输出且没提供 `currentFrame`，10 条用例全挂；补齐第二路输出与 `currentFrame` 后恢复。
- `mixBacking.ts` 的声道守卫、`stemMixerPlayer.ts` 的 `data?.type`、`mixStems.ts` 的 `import()` 类型注解：改成 `channels.length < 8` / 去多余可选链 / 顶层 `import type`，消除 ESLint 新问题。

## 四、留给下一个人的事

- 修 vi locale 缺键（对方 B1–B3 与 runtimeHealth 新增的键）。
- 决定 `runtime-health-progress` 是否该从 `ipcChannels.mjs` 删掉，或改登记方式。
- `folia_karaoke_monitor_*` / `latency_calibration` 登记键与实际键名对齐。
- `transfersCommands` 与 `navidromeService` 的 localStorage 读取要加 `typeof` 守卫，否则 node 环境的单测会继续在 collect 阶段挂。
- P3-3 等 B3 的实测报告出来后再评估是否立项。
