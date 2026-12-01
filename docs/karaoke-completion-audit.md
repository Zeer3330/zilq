# K 歌 B1–B7 完成效果审计（2026-11-30）

审计对象：`docs/karaoke-implementation-plan.md` 的 P0-1…P3-3（批次 B1–B7）。

审计方式：**独立复跑验证 + 逐条核锚点**，不采信实施报告自述。参照报告：

`docs/karaoke-b4-b7-report.md`（B4–B7 实施方自述）。代码全部处于未提交工作区状态。

## 0. 复跑验证结果（本机实测）



| 检查                                                     | 结果                                                                             |
| ------------------------------------------------------ | ------------------------------------------------------------------------------ |
| `npm run typecheck`                                    | ✅ 0 错误                                                                         |
| `npx vitest run test/unit/karaoke test/unit/stemMixer` | ✅ 31 文件 / 210 用例全过                                                             |
| `npm run dedicatus`                                    | ✅ 新问题 0（基线内 33）                                                                |
| 全量 `npx vitest run`                                    | ⚠️ 40 文件 / 29 用例失败；**与 K 歌相关 3 条**（见 §3），其余属 lxmusic/coven/mods/online 等其它在飞任务 |

K 歌单测覆盖核对：`test/unit/karaoke/` 29 个文件，P0-1…P3-2 每项都有对应纯逻辑测试

（latencyCalibration /vocalChain/loudness /pitchShiftMath/reverb /monitorContextPlan/

inputHealth /autoAlign/lyricAlign /vocalDenoise/smartGuide /presets/scoringDimensions /

pitchCorrect /mvComposer/vocalTimelineLines 等）。

## 1. 逐条结论



| 项                  | 结论          | 证据（文件：行）                                                                                                                                                                                                                                                                                                             |
| ------------------ | ----------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| P0-1 校准 + 补偿       | ✅ 落地        | `monitor/latencyCalibration.ts`、`useLatencyCalibration.ts`、`calibrationBridge.ts`；`monitorDevices.ts:108`（±600）、`:117-123`（校准优先）；`MonitorDrawer.tsx:137-156` 校准按钮 / 结果 / 失败提示；命令 `settingsCommands.ts:57`；键登记 `storageKeys.mjs:153`。**⚠️ 成品 <35ms 真机复测报告缺**（§2）                                                      |
| P0-2 升降调           | ✅ 落地        | `stemMixer.worklet.ts:104,223-224`（key 消息）、`:338-356`（双粒状移调、预分配环形缓冲）；`pitchShiftMath.ts` + 单测；评分目标平移见 KaraokeStage envelope 接线                                                                                                                                                                                       |
| P0-3 美化链进成品        | ✅ 落地        | `record/vocalChain.ts` 单一真源；`monitorEngine.ts:4,62-65` 读同一常量；`karaokeRecorder.ts:6` 成品链                                                                                                                                                                                                                              |
| P0-4 总线 / 响度 / 声伴比 | ✅ 落地        | `record/loudness.ts`；`mixStems.ts:54-79`（−14 LUFS + −1 dB tanh 软膝）、`:104-105` 立体声湿声、`:23,27` referenceRatio 初值                                                                                                                                                                                                       |
| P1-1 率统一           | ✅ 落地        | `karaokeRecorder.ts:19-20` FALLBACK\_RATE、`:379` 取播放 context 率、`:434` 整数直拷、`:87` 异率走离线重采样；最近邻路径已删                                                                                                                                                                                                                    |
| P1-2 混响            | ⚠️ 落地但偏离    | `reverb.ts:79-123`（fetch + 缓存 + 失败保底、立体声、18ms preDelay）；`monitorEngine.ts:158` 同源。**IR 为程序化合成（CC0）而非计划要求的真实采样 IR**：`src/assets/ir/LICENSE.md`、`dev/karaoke/generateIr.mjs`。许可证干净、听感优于旧白噪声，但「真实房间 IR」验收未字面达成                                                                                                          |
| P1-3 独占 / 合并       | ⚠️ 代码落地、验收缺 | `main.cjs:310-312`（启动开关）、`:6873-6878`（IPC）；`DesktopPage.tsx:32,152-156` 设置行；`monitorContextPlan.ts` + `useKaraokeMonitor.ts:131-133` 共享 context。**❌ 独占 / 共享往返实测报告缺**（probe 目录只有麦克风电平 trace）；**❌ 锚点覆盖测试红**（§3）                                                                                                        |
| P2-1 自动对齐          | ✅ 落地        | `record/autoAlign.ts`；`karaokeRecorder.ts:372,412`（alignOffsets 透传）；`KaraokeStage.tsx:892` 结算「自动对齐」；`vocalTimelineLines.test.ts`                                                                                                                                                                                     |
| P2-2 音符谱 / 逐字      | ✅ 落地        | `lyricAlign.ts`、`noteScoreRun.ts`；`beatGridKeys.ts:47-50` 键前缀；缓存命中退回分支有测试                                                                                                                                                                                                                                            |
| P2-3 降噪三档          | ✅ 落地        | `karaokeTake.ts:86,102` 默认 off；`vocalDenoise.ts` gate；`useKaraokeMonitor.ts` 自动开逻辑已删；`KaraokeStage.tsx:1613` 三档 seg                                                                                                                                                                                                  |
| P2-4 收音检测          | ✅ 落地        | `monitor/inputHealth.ts`、`useInputHealth.ts`；`KaraokeStage.tsx:338,1296-1297` chip + 电平 title；离散等级通知                                                                                                                                                                                                                 |
| P2-5 智能伴唱          | ✅ 落地        | `smartGuide.ts`（滞回 / 最短保持 / 手动让路）；`KaraokeStage.tsx:550-569,1428-1435`；命令 `karaokeCommands.ts:28`；键 `storageKeys.mjs:163`                                                                                                                                                                                            |
| P2-6 preset        | ⚠️ 落地但偏离    | `presets/` 5 档 + index；`KaraokeStage.tsx:1545` 分段按钮；湿声按 preset 缓存；命令 `karaokeCommands.ts:13`。**命令未做 picker surface（循环切档）**，实施报告偏差 1 已声明                                                                                                                                                                              |
| P2-7 五维打分          | ⚠️ 落地、校准缺   | `scoring.ts:62-68` 权重、`:103-155` 气息 / 颤音 / 动态特征、`:196-198` 窗口接入；`KaraokeStage.tsx:116-135` 雷达。校准目录与工具已补（`test/manual/karaoke-score-calibration/`，24 段夹具 + 可听 WAV + 拟合脚本）；**真人标注未填，权重仍是未校准初值**                                                                                                                                             |
| P3-1 修音            | ⚠️ 落地但偏离    | `record/pitchCorrect.ts`；`karaokeRecorder.ts:374,414-415`；逐句勾选 + 强度。**非 PSOLA：段内重采样 + 尾 40ms 交叉回原声**（报告偏差 2，正弦测试证伪 PSOLA 后改规则版）；段尾回原音高是已知代价                                                                                                                                                                          |
| P3-2 导出 / MV       | ⚠️ 部分落地     | `electron/karaokeExport.cjs:15-20,53`（wav/flac/mp3/m4a + FFMPEG\_MISSING 降级）；`mv/mvRecorder.ts`+`mvComposer.ts`；`KaraokeStage.tsx:945,970-1009,1646`；IPC 登记 `ipcChannels.mjs:55`。干声导出（`vocal.wav`）与 `karaoke-export` 命令已补；⚠️ MV 为 720p WebM 简化画面（封面 + 歌名 + 当前句 + 进度），非计划「复用舞台渲染」 |
| P3-3 native        | ⚪ 未触发（符合约定） | 无代码。触发判定依据见 `docs/karaoke-latency-report.md`：本机独占档往返反而更差，P3-3 暂缓立项；真机环回仍缺                                                                                                                                                                                                                                                                     |

## 2. 验收证据缺口（真机 / 离线报告类）



1. **P0-1 成品偏移 <35ms**：校准函数与单测在，真机声学环回仍缺（`docs/karaoke-latency-report.md` 只给出浏览器音频栈的估算，click 环回未收到回声）。

2. **P1-3 独占档往返 <40ms 实测报告**：`docs/karaoke-latency-report.md` 已有两档对比（共享 ≈52ms，独占 ≈138ms，本机独占更差）；真机声学环回仍缺，P3-3 据此暂缓。

3. **P2-7 权重校准报告**：工具与流程已建（24 段可听夹具 + 拟合 + 权重敏感性报告），**真人 20–30 条标注未填**；五维权重仍为初值。

4. 听感 A/B：降噪有 wav 与客观数字（`docs/karaoke-ab-objective.json`）；**preset 五档可分 / 修音自然度 / 移调瞬态** 三项真人盲听仍无记录，记录模板见 `test/manual/karaoke-score-calibration/blind-ab-template.md`。

## 3. 当前红测试（K 歌相关，需修）



1. `test/unit/i18n/vietnameseLocale.test.ts`：vi 缺 B1–B3 新增键

   （`karaoke.calibrate*`、`karaoke.monitor*Failed`、`karaoke.denoise_*`、`karaoke.inputHealth_*`、

   `karaoke.mix*` 等约 77 键差集中的一部分）+ `runtimeHealth.*Failed`（相邻功能）。

   本 fork 有四份 locale，计划写的「三份」口径过时。

2. `test/unit/dedicatus/contracts/storageKeys.test.ts`（D507）：登记键

   `web:folia_karaoke_latency_calibration`、`web:folia_karaoke_monitor_*` 被判「代码不再同名使用」。

   实际键名仍在 `monitorSettings.ts:11-19` 的 KEYS 对象里 ——**扫描器认不出经 KEYS 间接引用的字面量**，

   需改扫描口径或把字面量暴露给扫描（不能删登记键）。另含相邻 `main:BUNDLED_MODS_SEED`。

3. `test/unit/settings/settingsAnchorCoverage.test.ts`：报

   「karaokeExclusiveAudio is not on the desktop page」。DesktopPage 实际渲染了该行

   （`:152-156`，WIN\_ONLY 条件排）—— 覆盖测试的平台假设与条件排不匹配，需核测试口径或改声明方式。

4. 相邻非 K 歌：`contracts/ipc.test.ts` 的 `runtime-health-progress`（只 send 无 handle）等，归对应功能负责人。

## 4. 功能缺口清单（相对计划原文）



* 真人五维标注与三项听感盲听（§2.3–2.4）：工具已备，记录仍缺。

* 真机声学环回报告（§2.1）：浏览器音频栈估算与失败尝试见 `docs/karaoke-latency-report.md`。

* preset picker surface（已声明偏离，可接受，记录在案）。

## 5. 范围外提醒



* UI 计划 `docs/karaoke-nav-ui-plan.md` 的 C1–C3（K 歌一级导航页、独立完成面板三步流）**未落地**；

  当前结算控件（雷达 / 对齐 / 修音 / 降噪 /preset/ 导出）内嵌在 `KaraokeStage.tsx`（已超大小警戒值，

  按 §E 应拆 `karaoke/settle/*`）。本轮审计只覆盖 B1–B7，不含 C 批。

* 全部改动未提交；是否提交由用户决定（development-workflow）。

## 6. 结论

**B1–B7 的代码面基本完成**：17 项中 12 项按计划落地、4 项带已声明或本文新登记的偏离落地、

1 项（P3-3）按条件未触发；类型 / 边界 / K 歌单测全绿。**但「完成效果」不等于「验收通过」**：

3 条 K 歌相关契约测试红、干声导出与导出命令缺、三份真机 / 校准验收报告缺 ——

在这些补齐前，不应宣称对标商业软件的验收达成（尤其耳返延迟与成品偏移这两项用户最敏感的指标）。

建议下一步顺序：① 修 §3 三条红测试（小改）；② 补干声导出 + 导出命令（小改）；

③ 跑 probe 出独占 / 共享往返与成品偏移报告（决定 P3-3 是否立项）；④ 听感 A/B 与权重校准；

⑤ 再启动 C 批 UI（导航页 + 完成面板拆分）。