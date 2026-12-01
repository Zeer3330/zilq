# Folia K 歌 P0–P3 实施计划（2026-11-30）

决策来源：`docs/karaoke-plan.md` §16（v8 对标商业 K 歌软件的优化路线）。本文把 §16 的 17 个事项
展开成可执行的修改计划：每项给出落点（文件 / 函数）、方案、新增文件、登记点、测试、验收与风险。
路线本身的取舍（做什么、不做什么）以 §16 为准，本文不重复论证。

读法：每个事项一节，编号与 §16 一致（P0-1…P3-3）。§2 是批次与依赖，§3 是全局约束，§4 是风险登记。
动手前按 `development-workflow` 挑当批真正相关的 skill 读；本文引用的 skill 名都在 `skills/` 下。

---

## 1. 事项计划

### P0-1 环回延迟校准 + 补偿公式改 capture+output

**现状锚点**

- `src/karaoke/monitor/useKaraokeMonitor.ts:155-162`：只补采集延迟，注释明确不补输出侧。
- `src/karaoke/monitor/monitorDevices.ts:94-119`：`measureMonitorLatency` / `effectiveDelayMs`，
  手动范围 −100…200 ms。
- `src/karaoke/record/karaokeRecorder.ts:141-146`：`micCaptureLatencyMs` 读 `getSettings().latency`
  （本机有报告，但是 target 值，见 §16.1）。
- `src/karaoke/monitor/monitorSettings.ts:68,95`：manualOffset 钳制 −100…200。
- `src/karaoke/karaokeTake.ts:105`：`setDelayMs` 钳制 −100…200。

**方案**

1. 新增纯函数 `src/karaoke/monitor/latencyCalibration.ts`：
   - `makeClickTrain(rate, count, intervalSec): Float32Array`：短脉冲串（5 ms  Hann 窗正弦 burst，
     间隔 250 ms，共 6 个），峰值 −6 dBFS。
   - `estimateOffsetMs(recorded, reference, rate): number | null`：对两条信号取 1 ms hop 的能量包络，
     在 ±800 ms 滞后范围做归一化互相关，取峰；峰信噪比不足返回 null。纯数组运算，node 可测。
2. 新增 `src/karaoke/monitor/useLatencyCalibration.ts`（hook，编排）：
   - 校准时用**临时** `getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false,
     autoGainControl: false, deviceId } })` 拿一路干净麦克风（AEC 会吃掉 click，不能复用演唱流）；
     播 click 走当前耳返输出设备（独立短命 AudioContext + setSinkId），录 2 s；
     调 `estimateOffsetMs` 得「输出+采集」总延迟；停临时流。
   - 结果按 `输入设备id×输出设备id` 存 JSON map；失败给 i18n 提示，不写值。
   - 校准期间暂停演唱录音（`recorder.pause()` / `resume()`），避免 click 进成品。
3. 补偿模型（`monitorDevices.ts`）：
   - `effectiveDelayMs(mode, manualOffsetMs, measuredMs, calibratedMs | null)`：
     auto 档优先用校准值，无校准退回 `capture + max(outputLatency, baseLatency)` 估计；
     manual 档 = 基准 + 手动偏移。钳制统一放宽到 **±600 ms**（对标全民K歌手动面板）。
   - `useKaraokeMonitor.ts:155-162` 改读新模型；`karaokeTake.setDelayMs` 与
     `monitorSettings.setManualOffsetMs` 的钳制同步改 ±600。评分端（`KaraokeStage.tsx:382`
     `micTime = lyricTime - delayMs/1000`）与成品端（`karaokeRecorder.ts:414,480`）读同一个
     store 值，不改方向，只改数值来源。
4. UI：`MonitorDrawer.tsx` 延迟一行加「校准」按钮 + 校准结果/时间显示；校准中禁用设备下拉。

**新增文件**：`monitor/latencyCalibration.ts`、`monitor/useLatencyCalibration.ts`。
**修改文件**：`monitorDevices.ts`、`useKaraokeMonitor.ts`、`monitorSettings.ts`、`karaokeTake.ts`、
`MonitorDrawer.tsx`、`i18n/locales/{en,zh-CN,in}.ts`（`karaoke.calibrate*`）。
**登记点**

- 存储键 `web:folia_karaoke_latency_calibration`（JSON map）→ `dev/dedicatus/storageKeys.mjs` 追加；
  读写经 `stores/storagePrimitives.ts`。
- 功能性动作 → 命令面板 `karaoke-calibrate-latency`（`commands/settingsCommands.ts`，
  `defineCommand`，`platform: ['electron','web']`，`isAvailable` 与抽屉按钮同一判断）；
  三份 i18n + 中英文关键词（拼音构建期生成，不手写）。
- 不进外观导入导出（功能性设置，`appearanceDestinations.mjs` 写明去向：命令面板）。

**测试**：`test/unit/karaoke/latencyCalibration.test.ts`（合成 click + 已知延迟副本 + 噪声 →
误差 ≤2 ms；无信号 → null）；`monitorDevices.test.ts` 补 ±600 钳制与校准优先分支。
真机：`test/manual/karaoke-mic-probe/` 加校准复测脚本，成品偏移 <35 ms（§16 验收）。
**风险**：蓝牙输出校准值无意义（耳返已硬拦蓝牙，校准按钮在无线输出时禁用）；校准 UX 摩擦——
首次进 K 歌且无校准值时给一次性提示，不强制。

---

### P0-2 升降调接上音频

**现状锚点**

- `src/karaoke/karaokeTake.ts:106`：`key` −5…+5，仅 `KaraokeStage.tsx:167,1070-1072` UI 读。
- `src/services/stemMixer/stemMixer.worklet.ts:300-309`：`own()` 算主路 ownL/R 与旁路 dryL/R；
  `:383-439` 逐采样循环；`:113` `speed = STEM_RATE / sampleRate`。
- 引导目标：`KaraokeStage.tsx` 的 `envelope`（来自 `guidePitchRun` 的逐帧 midi）。

**方案（首选：worklet 内双抽头粒状移调，零新依赖）**

1. worklet 加消息 `{ type: 'key', semitones: number }`，存 `pitchRatio = 2 ** (semitones / 12)`。
2. 在 `own()` 之后、写输出之前，对 ownL/R 与 dryL/R 各过一个**双抽头移调器**：
   读位置按 `speed * pitchRatio` 前进，在长度 W≈50 ms 的滑动窗内回绕；两个抽头相距 W/2，
   等功率交叉淡化拼接。输出消耗速率不变 → **速度不变、只移调**。状态（读位置、窗相位）
   预分配为成员字段，音频线程不分配（守 `frontend-runtime-guardrails` 热路径规则）。
   主路透传段（blend=0，含 B 档中置抵消后的 xL/xR）同样过移调器，保证没分轨时也能升降调。
3. `stemMixerPlayer.ts` 加 `setKey(semitones)` → post 消息；`useStemMixer.ts` 订阅
   `useKaraokeTakeStore.key` 变化调它（进 K 歌时补一次当前值，同 `setCenterCancel` 的补发模式）。
4. 评分与引导带同步：`KaraokeStage.tsx` 构建 envelope / 画目标带处把目标 midi `+ key`；
   `drawPitch` 的音高窗口上下界随 key 平移。麦克风检测值不动（唱的人实际唱高/低了）。
5. 成品一致性：worklet 第二路（录进成品的伴奏）与引导人声都经移调 → `capturedPcm` 天然带调，
   导出链不用改。

**备选（记录，不首选）**：主线程 SoundTouch/RubberBand WASM 逐块移调。质量上限更高（保瞬态），
但引入新依赖、要处理块边界状态与处理器延迟偏移，且不在 worklet 热路径内难保实时。
首选方案听感不达标（±2 半音出现明显合唱感/鼓糊）时再升级，升级只换移调器实现，消息与接线不变。

**新增文件**：无（数学内联 worklet；若抽纯函数镜像测试，放 `services/stemMixer/pitchShiftMath.ts`
仅供单测，worklet 不 import）。
**修改文件**：`stemMixer.worklet.ts`、`stemMixerPlayer.ts`、`useStemMixer.ts`、`KaraokeStage.tsx`、
i18n（若加提示文案）。
**登记点**：无新存储键（key 是会话态）；无新 IPC。
**测试**：`test/unit/karaoke/` 加引导目标平移映射测试；移调器数学若抽镜像纯函数则单测
（正弦输入 → 输出 f0 = 输入 × ratio，长度不变）；真机听感 + `test/manual/karaoke-key-shift/`
探针（±5 各档录音对比时长与频谱）。
**验收**：±5 可闻、成品时长不变、评分目标同步、鼓点冲击感可接受（±2 内无明显涂抹）。
**风险**：粒状移调对全混音的瞬态有涂抹——这是首选方案的已知代价，验收里写明；大调移（±5）
质量下降属预期，UI 不承诺录音棚级。

---

### P0-3 耳返美化链进成品

**现状锚点**

- `src/karaoke/monitor/monitorEngine.ts:56-98`：高通 80 / 260 Hz −3 / 3.2 kHz +2.5 /
  压缩 −18 dB 3:1 / 限幅 −1.5 dB 20:1。
- `src/karaoke/record/karaokeRecorder.ts:327-448` `prepareStems`：人声 = 原始 PCM +（降噪），
  **无任何 EQ/压缩**；`mixStems.ts:45-55` 裸加。

**方案**

1. 新增 `src/karaoke/record/vocalChain.ts`：
   - `VOCAL_CHAIN_PARAMS`：把 monitorEngine 现有五组节点参数抽成单一常量对象（单一真源）。
   - `renderVocalChain(vocal: AudioBuffer, params): Promise<AudioBuffer>`：OfflineAudioContext
     按同参数建链渲染。
   - 追加两级（参数也进常量对象）：
     - **de-esser**：高频带（>5.5 kHz highshelf 分出）单独压缩（threshold −24、ratio 4、
       attack 1 ms、release 60 ms）再合回——Web Audio 无侧链，用分带压缩近似，离线可接受。
     - **激励器**：并联高通 >4 kHz → `WaveShaperNode`（tanh 曲线，预生成 1024 点）→ 增益 0.12 混回。
2. `monitorEngine.ts` 改为从 `VOCAL_CHAIN_PARAMS` 建节点（数值不变，听感不变），删本地重复常量。
3. `prepareStems`：降噪之后、写 vocalClip 之前跑 `renderVocalChain`。链参数当前固定，
   放准备阶段保持预览廉价；P2-6 preset 化时再迁到 renderMix 的按 preset 缓存（见该节）。
4. 混响 pre-delay 对齐在 P1-2 一起做；本项不动 reverb。

**新增文件**：`record/vocalChain.ts`。
**修改文件**：`monitorEngine.ts`、`karaokeRecorder.ts`。
**登记点**：无。
**测试**：`test/unit/karaoke/vocalChain.test.ts`——node 无 OfflineAudioContext，测**参数契约**
（monitor 与成品读同一对象、字段齐全、数值在安全范围）+ de-esser/激励器的纯系数/曲线生成函数；
渲染听感走真机 A/B（`test/manual/` 加 A/B 脚本：同一段干声分别过实时耳返与离线链，录回对比）。
**验收**：成品与耳返 A/B 音色/动态一致；齿音不刺；弱唱不被压平。
**风险**：分带 de-esser 近似可能误压高频空气感——参数保守，验收听感把关。

---

### P0-4 总线限幅 + 响度归一 + 智能声伴比

**现状锚点**

- `src/karaoke/record/mixStems.ts:45-55`：`mixSamples` 裸加，无总线处理；
  `karaokeRecorder.ts:77-109` `audioBufferToWav` 硬钳制 ±1。
- `src/services/stemMixer/mixBacking.ts:41-71`：`renderCapturedBacking` 用原曲−人声；
  块里第 6/7 声道就是人声（`CapturedBackingChunk.channels`）。
- `KaraokeStage.tsx:181-182`：vocalGain/backingGain 初始写死 1（`:713-714` 重唱也重置回 1）。

**方案**

1. 新增 `src/karaoke/record/loudness.ts`（纯函数，node 可测）：
   - `measureLufs(stereo, rate): number`：ITU-R BS.1770 K 加权（两级 biquad 系数写死）+
     400 ms 块均方 + 绝对/相对门限。
   - `gainToTarget(currentLufs, targetLufs): number`。
2. `mixStems.ts`：`mixSamples` 之后加离线总线段——
   响度归一到 **−14 LUFS**（乘增益）→ 采样峰值限幅（ ceiling −1 dB，软膝 tanh，与 worklet
   `softLimit` 同曲线思路）→ 写 out。`renderMix` 末尾调用；`mixSamples` 保持纯数组加法供回归。
3. 智能声伴比：
   - `mixBacking.ts` 加 `vocalRmsOf(chunks): number`（人声声道 RMS，只算有信号块）。
   - `prepareStems` 返回里附 `referenceRatio`：原唱人声 RMS / 伴奏 RMS（伴奏用 capturedPcm RMS）。
   - `KaraokeStage.tsx` finishTake 拿到 stems 后按 `referenceRatio` 设 vocalGain/backingGain
     初值（钳在 0.5…1.5，避免极端参考把推子推飞），用户仍可拖。
4. 导出 WAV 仍 16-bit；限幅后不会硬削。

**新增文件**：`record/loudness.ts`。
**修改文件**：`mixStems.ts`、`mixBacking.ts`、`karaokeRecorder.ts`、`KaraokeStage.tsx`。
**登记点**：无。
**测试**：`test/unit/karaoke/loudness.test.ts`（已知电平正弦/粉噪 → LUFS ±0.5；静音 → −∞ 处理）；
`mixStems.test.ts` 补「输出峰值 ≤ ceiling」「归一后响度达标」；`vocalRmsOf` 与初值映射纯函数测试。
**验收**：成品 −14±1 LUFS、无硬削波；人声相对伴奏的位置接近原唱。
**风险**：−14 LUFS 对唱得很轻的用户会抬底噪——与 P2-3 降噪/门限联动，门限在归一之前。

---

### P1-1 统一采样率，删手工重采样

**现状锚点**

- `karaokeRecorder.ts:14` `SAMPLE_RATE = 44100`；`:376-396` `write()` 用 `Math.floor(i*ratio)`
  最近邻；`:432-440` vocalClip 按 44.1k 建。
- `vocalTimeline.ts:78-119` `buildVocalTrack` 线性插值（无抗混叠）。
- worklet 块本身 44.1k，但 `capturedPcm` 是**设备采样率**（`stemMixerPlayer.ts:380-388`）。

**方案**

1. `prepareStems` 的目标率改为 `player.audioContext().sampleRate`（拿不到 player 退回 48000），
   不再写死 44100。`SAMPLE_RATE` 常量删除或改名 `FALLBACK_RATE`。
2. `capturedPcm` 与目标率相同 → `write()` 走**整数直拷**分支（ratio===1），删最近邻路径。
3. webm 兜底段（opus 解出 48k）与目标率不同时，用 OfflineAudioContext 内置重采样
   （BufferSource 接目标率 context）替换手工循环；`buildVocalTrack` 同理：率相同直拷，
   不同交给离线 context，函数保留但只作纯拼装。
4. `audioBufferToWav` 已按 `buffer.sampleRate` 写头，不用改；成品自然变 48k。
5. `mixStems.renderMix` 的 rate 取自 backing（已是），不动。

**修改文件**：`karaokeRecorder.ts`、`vocalTimeline.ts`、`mixStems.ts`（注释/类型微调）。
**登记点**：无。
**测试**：`vocalTimeline.test.ts` 补「同率逐样本相等」「异率走离线重采样（mock context 或纯函数分支）」；
`mixBacking.test.ts` 不变。真机：成品伴奏与源伴奏频谱对比无新增混叠（probe 脚本）。
**验收**：同率路径 bit-exact；48k 导出；无地板噪声式混叠。
**风险**：48k 成品体积 +9%——可接受；旧 44.1k 缓存 take 不迁移（takes 是单次产物）。

---

### P1-2 混响：真实 IR + 双声道湿声 + pre-delay 对齐

**现状锚点**

- `src/karaoke/reverb.ts:30-47` 白噪声指数衰减 IR；`:50-70` `renderReverbWet` 用
  `OfflineAudioContext(1,…)` → **成品湿声单声道**；无 pre-delay。
- `monitorEngine.ts:17-18,89-97`：实时侧有 18 ms preDelay、双声道 IR。

**方案**

1. 资产：`src/assets/ir/` 放 2 条真实采样 IR（studio room ≈0.8 s、hall ≈1.8 s，48 kHz 立体声，
   来源 OpenAIR 等可商用/公有领域库，**许可证文件随资产入库**）。体积控制每条 <300 KB。
2. `reverb.ts`：
   - `loadReverbImpulse(context, mode): Promise<AudioBuffer>`：fetch + decodeAudioData，
     按 context 缓存（WeakMap）；加载失败退回现有合成 IR（保底不断声）。
   - `renderReverbWet` 改 `OfflineAudioContext(2,…)`，串入与实时侧相同的 18 ms preDelay；
     湿声返回立体声（`MixStems.reverbWet` 类型从 `Float32Array` 改 `{left,right}`，
     `mixSamples` 两声道各加各的湿声）。
   - IR 自带早期反射与高频阻尼；合成保底 IR 补几个早期反射抽头 + 一阶低通阻尼，缩小保底与真实差距。
3. `monitorEngine.ts` 的 convolver 改用 `loadReverbImpulse`（同一资产），实时/成品同源。
4. `REVERB_SHAPES` 的 seconds/decay/wet 保留为保底参数与 wet 比例真源。

**新增文件**：`src/assets/ir/studio.wav`、`hall.wav`、`LICENSE.md`。
**修改文件**：`reverb.ts`、`monitorEngine.ts`、`mixStems.ts`（湿声类型）、`karaokeRecorder.ts`（类型）。
**登记点**：无（资产走构建打包，确认 vite assets 规则覆盖 .wav）。
**测试**：`reverb` 纯部分单测（wet 比例、preDelay 帧数、保底 IR 早期反射存在）；IR 加载与听感真机。
**验收**：成品混响有宽度、衰减自然；与耳返同档听感一致；资产缺失时保底可用。
**风险**：IR 许可证——只选明确可再分发来源，LICENSE 入库；包体 +~500 KB 可接受。

---

### P1-3 耳返延迟：独占音频开关 + context 合并

**现状锚点**

- `monitorEngine.ts:49`：耳返独立 `new AudioContext({ latencyHint:'interactive' })`。
- `electron/main.cjs:222-285`：启动期 commandLine 开关集中处。
- `useKaraokeMonitor.ts:117-145`：attach 决策。

**方案**

1. **独占音频（Windows）**：
   - 新设置 `KARAOKE_EXCLUSIVE_AUDIO`（主进程 electron-store）。启动期 main.cjs 读它，
     为真则 `app.commandLine.appendSwitch('enable-exclusive-audio')`（Chromium WASAPI 独占，
     缓冲可低至 ~3 ms）。**运行时切换需重启**：设置行用 `ConfirmDialog` 说明，写值后提示重启。
   - 设置 UI：`DesktopPage.tsx` 加「K 歌独占音频」行（`electronOnly`，kit `Row`+`Toggle`）；
     锚点登记 `settingsAnchorModel.ts`。
   - 独占失败（设备被占）Chromium 会退回共享——耳返 attach 后读实测往返，超阈值给 i18n 提示。
2. **context 合并**：
   - `monitorEngine.attach` 加可选 `sharedContext: AudioContext`：耳返输出设备与伴奏播放设备
     解析后相同（`useKaraokeMonitor` 判定，含 default 归一）时，节点建在播放 context 上，
     不 setSinkId、teardown 只断节点**绝不 close 共享 context**；不同设备才走独立 context。
   - 合并判定抽纯函数 `monitorContextPlan(playbackDeviceId, monitorDeviceId, devices)`，node 可测。
3. 实测：`test/manual/karaoke-mic-probe/` 加往返测量（click 环回，复用 P0-1 的
   `estimateOffsetMs`），报告共享/独占两档数值；面板「实测」行显示环回值而非估计值。

**新增文件**：`monitor/monitorContextPlan.ts`（纯函数）。
**修改文件**：`electron/main.cjs`（启动开关）、`electron/preload.cjs`（读写设置 IPC）、
`monitorEngine.ts`、`useKaraokeMonitor.ts`、`DesktopPage.tsx`、`settingsAnchorModel.ts`、
`monitorSettings.ts` 或新 store、i18n ×3（主进程若有文案含 zh-TW 手写）。
**登记点**

- IPC `karaoke-exclusive-audio-get/set`：`dev/dedicatus/ipcChannels.mjs` first-party + 原因；
  preload 暴露经现有守卫工厂。
- 存储键 `main:KARAOKE_EXCLUSIVE_AUDIO` → storageKeys.mjs；`storeContract` 快照同步。
- 命令面板 `karaoke-exclusive-audio-toggle`（`createToggleCommand`，`platform:['electron','win']`，
  危险/需重启 → **不给 executeShortcut**，执行走确认）。
- 功能性设置，不进外观导入导出；`appearanceDestinations.mjs` 写明去向。

**测试**：`monitorContextPlan` 单测（同设备合并/异设备独立/default 归一）；主进程开关读取单测
（参照 `updateChannels.test.ts` 模式）；往返真机实测。
**验收**：独占档环回往返目标 <40 ms（实测报告）；合并档比独立档至少省一层输出缓冲；
设备被占时优雅退回共享 + 提示。
**风险**：独占占用输出设备，其他应用无声——设置文案明示；采样率须匹配设备，不匹配时 Chromium
行为需实测，必要时独占档强制 context sampleRate = 设备率（与 P1-1 联动）。

---

### P2-1 自动对齐（原唱参考，整曲 + 按句）

**现状锚点**

- `karaokeRecorder.ts:414,480`：整段平移 delayMs。
- `vocalTimeline.ts:78-119`：按块写歌时间轴。
- `mixBacking.ts`：块含人声声道（原唱参考来源）。
- `KaraokeStage.tsx:628-661`：结算预览；延迟 stepper 在 MonitorDrawer。

**方案**

1. 新增 `src/karaoke/record/autoAlign.ts`（纯函数）：
   - `envelopeOf(signal, rate, hopMs=10): Float32Array`。
   - `estimateAlignment(vocal, reference, rate, lines): { globalMs, perLine: {lineIndex, offsetMs}[] }`：
     整曲 ±600 ms 互相关求粗偏；再对每行歌词区间在粗偏 ±150 ms 内细搜。参考 = 原唱人声。
2. `mixBacking.ts` 加 `renderCapturedVocal(chunks, frames): BackingChannels`（第 6/7 声道，
   与 renderCapturedBacking 同构）。
3. `vocalTimeline.buildVocalTrack` 加可选 `lineOffsets: {fromSec,toSec,shiftSec}[]`：
   块落点按所在行附加偏移（块跨行时按块起点行归属，误差上界 = 块长 85 ms，可接受；
   后续 P3-1 句内伸缩再细化）。
4. `prepareStems` 接收 `align` 参数透传；`karaokeTake` 加会话态 `alignOffsets`（不持久化）。
5. UI：结算页延迟行旁加「自动对齐」按钮 → 跑估计 → 写 delayMs（global）+ alignOffsets，
   显示 applied 值；手动 stepper 仍可覆盖（覆盖时清 perLine）。

**新增文件**：`record/autoAlign.ts`。
**修改文件**：`mixBacking.ts`、`vocalTimeline.ts`、`karaokeRecorder.ts`、`karaokeTake.ts`、
`KaraokeStage.tsx`、i18n ×3。
**登记点**：无新键（会话态）。
**测试**：`autoAlign.test.ts`（合成干声 + 平移/加噪原唱 → 整曲误差 ≤5 ms；两行不同偏移 →
perLine 各自恢复）；`vocalTimeline.test.ts` 补 lineOffsets 分支。
**验收**：合成 ≤5 ms；真实 take 主观同步改善；任何情况下不劣于手动（保留手动覆盖）。
**风险**：分离原唱带伪影 → 包络相关峰不锐——加峰信噪比门限，不足时只给整曲不给按句，并提示。

---

### P2-2 逐字歌词强制对齐 + 音符谱（差异化）

**现状锚点**

- `guidePitchRun.ts:24-31`：`KaraokeGuidePitch { midi, clarity, energy? }` 逐帧（GUIDE_FPS）。
- `KaraokeStage.tsx` envelope / 逐字填充用 `buildWordGraphemeTimings`（行级歌词时间）。
- 分析缓存键模式：`services/analysis/beatGridKeys.ts`（`KARAOKE_GUIDE_PREFIX`）。

**方案（分两阶段，本项做 A）**

- **阶段 A（本项）**：从引导音高反推音符谱 + 字级对齐。
  1. 新增 `src/karaoke/lyricAlign.ts`（纯函数）：
     - `segmentNotes(midi, clarity, energy, fps): {start,end,midi}[]`：稳定音高游程 → 音符
       （最短 60 ms，clarity/energy 门限，八度跳修复复用 `pitch.repairOctaveJumps`）。
     - `alignCharsToNotes(line, notes, energy): {char, start, end}[]`：行内字数与音符数做
       DTW（代价 = 时间重叠 + 能量起音匹配），重复字/标点/空格按 `wordSegmentation` 与
       grapheme 规则处理（守 reuse-project-utilities：不手写分词）。
  2. 产物 `KaraokeNoteScore` 写分析缓存 `karaoke_notes_v1_<key>`（`services/db.ts`，
     键前缀登记进 beatGridKeys 同族）；`KaraokeStage` 的 envelope 与逐字填充改读它，
     读不到退回现状（行级 + guide 直出），不断功能。
  3. 评分目标音符用 noteScore（比逐帧 midi 更稳），P2-7 的维度特征也吃它。
- **阶段 B（记录，不在本批承诺）**：whisper.cpp CTC 真·逐字时间戳（新依赖 + 模型下载）。
  阶段 A 听感/打分达标则 B 缓行；不达标再立项。

**新增文件**：`lyricAlign.ts`。
**修改文件**：`guidePitchRun.ts`（消费/缓存）、`KaraokeStage.tsx`、`beatGridKeys.ts`（键前缀）、
i18n（若加「正在对齐歌词」进度文案）。
**登记点**：分析缓存键按现有 analysis 键模式（D507 若扫描覆盖则追加）。
**测试**：`lyricAlign.test.ts`（合成 midi 游程 + 字序列 → 边界误差 ≤80 ms；重复字、标点、
纯音乐行、空行）；缓存命中/退回分支。
**验收**：测试曲逐字填充与唱字对齐 ~80 ms 内；评分目标更稳；无 noteScore 时功能不回归。
**风险**：DTW 对拖腔/转音误配——能量起音权重保守，验收用多风格样本（慢歌/说唱/戏腔）抽测。

---

### P2-3 唱歌友好降噪（默认关 / 门限档 / RNNoise 可选）

**现状锚点**

- `record/vocalDenoise.ts`：RNNoise（语音模型）+ 工频陷波。
- `useKaraokeMonitor.ts:133-138`：首次开耳返**自动打开**降噪。
- `karaokeTake.ts:32,82`：`denoiseOn` boolean；`KaraokeStage.tsx:690-704` 切换重做 stems。

**方案**

1. `denoiseOn: boolean` → `denoiseMode: 'off' | 'gate' | 'rnnoise'`（会话态；旧值迁移：
   true→'rnnoise'，false→'off'，仅内存迁移，无持久化键）。
2. `vocalDenoise.ts` 加 `gateVocal(buffer)`：向下扩展器——噪声底取最静 10% 帧的 RMS 分位，
   门限 = 底 + 6 dB，低于门限按 −12 dB/oct 平滑衰减（attack 5 ms / release 120 ms），
   **弱唱尾音保留**（门限只压到底噪附近）。工频陷波保留，三档都过。
3. 默认 'off'；**删除首次监听自动打开**（`useKaraokeMonitor.ts:133-138` 与
   `autoDenoisedRef` 相关逻辑）。耳机场景 UI 推荐 'gate'（提示文案，不自动改）。
4. `prepareStems(duration, delayMs, denoiseMode)` 签名改；结算页三档 seg 控件。

**修改文件**：`vocalDenoise.ts`、`karaokeTake.ts`、`useKaraokeMonitor.ts`、`karaokeRecorder.ts`、
`KaraokeStage.tsx`、i18n ×3。
**登记点**：无新键。
**测试**：`vocalDenoise.test.ts`（gate 纯函数：合成底噪 + 弱尾音 → 底噪降 ≥10 dB、尾音保留 ≥−3 dB；
模式迁移）。
**验收**：弱唱/气声不被吃；嗡嗡声去除；不再自动开。
**风险**：用户已习惯自动降噪——提示文案解释取舍；'rnnoise' 保留给噪杂环境。

---

### P2-4 收音检测（录前/录中提示）

**现状锚点**

- `KaraokeStage.tsx:380-395`：已有麦克风 analyser 逐帧取数据（YIN 用）。
- `MonitorDrawer.tsx`：状态行可挂提示。

**方案**

1. 新增 `src/karaoke/monitor/inputHealth.ts`（纯 reducer，node 可测）：
   - `updateHealth(state, frame: Float32Array, rate): HealthState`：滚动 100 ms 峰值/RMS、
     爆音计数（|x|>0.99）、人声过小（有声段 RMS < −36 dBFS 持续 1 s）、
     背噪预估（最小统计法 0.5 s 窗，MCRA 简化版）。
   - 输出离散等级 `'ok'|'quiet'|'clipping'|'noisy'`，**只在等级变化时**通知 UI
     （守热路径规则：不逐帧 setState）。
2. 新增 `useInputHealth.ts`：挂在现有 analyser 取数据处（不另开 analyser），100 ms 节流喂 reducer。
3. UI：舞台头部小状态 chip（lucide 图标 + i18n），进 K 歌未开唱时做一次 1 s 预检；
   抽屉里显示背噪/电平数值。

**新增文件**：`monitor/inputHealth.ts`、`monitor/useInputHealth.ts`。
**修改文件**：`KaraokeStage.tsx`、`MonitorDrawer.tsx`、i18n ×3。
**登记点**：无。
**测试**：`inputHealth.test.ts`（合成过小/爆音/嘈杂/正常 → 等级正确，正常唱不误报）。
**验收**：四类提示按合成信号触发；正常演唱零误报；不增加可测 CPU。
**风险**：阈值拍脑袋——用 probe 录几档真实电平校准一次，写进测试 fixture。

---

### P2-5 智能伴唱（跑调时原唱渐入）

**现状锚点**

- `KaraokeStage.tsx:409-420`：100 ms tick 已有 `scoreWindow` 实时分。
- `useStemMixerStore.handleSetStemMixerGain('vocals', x)`：原唱推子（worklet 15 ms 平滑）。
- `karaokeSettingsStore.ts`：guideGainPercent（原唱音量偏好）。

**方案**

1. 新增 `src/karaoke/smartGuide.ts`（纯策略，node 可测）：
   - `nextGuideGain(state, {centsDev, clarity, voiced, noteActive}): {state, target}`：
     跑调（|cents|>60 持续 300 ms）或该唱却无声 → 目标 = 用户 guideGainPercent；
     回准 500 ms → 目标 0。滞回 + 最短保持，防泵动。
2. tick 的 100 ms 档里调策略；**target 离散变化时**才写 stem store（worklet 自己平滑）。
3. 开关：调音台抽屉「智能伴唱」seg；会话态 `take.smartGuideOn`，偏好存
   `karaokeSettingsStore` 新键 `folia_karaoke_smart_guide`。
4. 与手动原唱开关互斥：用户手动开原唱时智能伴唱暂停（不抢推子），关掉后恢复。

**新增文件**：`smartGuide.ts`。
**修改文件**：`KaraokeStage.tsx`、`karaokeTake.ts`、`karaokeSettingsStore.ts`、i18n ×3。
**登记点**：存储键 `web:folia_karaoke_smart_guide` → storageKeys.mjs；功能性开关 → 命令面板
`karaoke-smart-guide-toggle`（createToggleCommand）。
**测试**：`smartGuide.test.ts`（滞回、最短保持、手动互斥）。
**验收**：跑调 ~400 ms 内原唱可闻渐入；回准渐出；不泵动；不覆盖手动推子。
**风险**：与原唱开关/退出还原（useKaraokeStore 整份还原）的交互——退出时智能伴唱写的增益
也要进还原快照，测试覆盖。

---

### P2-6 音效 preset 系统（配置驱动）

**现状锚点**

- P0-3 的 `vocalChain.ts` 参数对象；`reverb.ts` REVERB_SHAPES；`mixStems.reverbWet` 按档缓存。
- 命令面板 surface 模式：`surfaces/pickerSurface.ts`。

**方案**

1. 新增 `src/karaoke/presets/`（功能目录，先平铺）：
   - `presetTypes.ts`：`VocalPreset = { id, chain: VocalChainParams, reverb: {ir, wet, preDelayMs},
     exciter, deesser }`。
   - `studio.ts / theater.ts / stairwell.ts / retro.ts / electric.ts`：5 个调校过的 preset
     （数据文件，各导出一个 preset）；`index.ts` 收集成数组（数据 registry，不需要 import.meta.glob）。
   - `studio` = 现状参数（默认，听感不回归）。
2. `vocalChain.renderVocalChain` 与 `monitorEngine` 吃 preset；`renderMix` 的缓存从
   `reverbWet: Map<reverbMode,…>` 扩为 `presetRender: Map<presetId, {chainOut, wet}>`
   （链+湿声一起按 preset 缓存，切档不重算链）。
3. 会话态 `take.presetId`；偏好存 `karaokeSettingsStore` 新键 `folia_karaoke_preset`。
4. UI：结算页 + 调音台抽屉 preset 选择（CustomSelect）；命令面板 `karaoke-vocal-preset`
   带 surface picker（惰性 load）。
5. P0-3 的固定参数路径迁到 preset 后，`prepareStems` 不再渲染链（链进 renderMix 缓存），
   准备阶段回到「拼装+降噪+门限」。

**新增文件**：`presets/*`（7 个）。
**修改文件**：`vocalChain.ts`、`reverb.ts`、`monitorEngine.ts`、`mixStems.ts`、`karaokeRecorder.ts`、
`karaokeTake.ts`、`karaokeSettingsStore.ts`、`KaraokeStage.tsx`、`MonitorDrawer.tsx`、
`commands/settingsCommands.ts` + surface、i18n ×3。
**登记点**：存储键 `web:folia_karaoke_preset`；命令三份 i18n + 关键词；功能性不进外观导入导出。
**测试**：preset 契约测试（id 唯一、参数合法、i18n key 齐全、studio===旧参数快照）。
**验收**：5 档听感可分；每档耳返==成品；切档 <100 ms（缓存命中）。
**风险**：调校工时——5 档先给保守可用值，后续按听感迭代（数据文件，改参数不动架构）。

---

### P2-7 打分维度扩展 + 权重校准

**现状锚点**

- `scoring.ts:36-94`：pitch/rhythm/completeness，权重 0.55/0.30/0.15。
- `pitch.ts`：YIN + `repairOctaveJumps`；`KaraokeStage` history 逐帧 {t,midi,clarity}。

**方案**

1. `scoring.ts` 加纯特征函数（吃 history + 可选 energy 序列）：
   - `breathScore`：长音（>400 ms）能量平稳度（RMS 变异系数）。
   - `vibratoScore`：midi 4–7 Hz 振荡、幅度 20–80 cents 的匹配度。
   - `dynamicsScore`：有声段 RMS 动态范围落在合理区间。
   - LiveScore 扩 `breath/technique`；总分权重重排（pitch 0.45 / rhythm 0.25 /
     completeness 0.10 / breath 0.10 / technique 0.10，**初值，待校准**）。
2. 校准流程（离线，不进运行时）：`test/manual/karaoke-score-calibration/` 收 20–30 条真实
   演唱 + 主观标注脚本；回归权重写回 scoring 常量，过程记录进该目录 README。
3. UI：结算页五维雷达（canvas 或 SVG 一次性绘制，非高频）；i18n。

**修改文件**：`scoring.ts`、`pitch.ts`（若抽特征）、`KaraokeStage.tsx`、`metrics.ts`、i18n ×3。
**新增文件**：`test/manual/karaoke-score-calibration/`。
**登记点**：无。
**测试**：`continuousScoring.test.ts` 扩（合成颤音/平稳长音/气声 → 特征值方向正确）。
**验收**：特征检测器合成信号通过；校准后分数与主观标注相关性报告；旧 S/A/B 阈值复核。
**风险**：维度加了但唱得差的人分更低——等级阈值与鼓励文案同步调（产品取舍，记录）。

---

### P3-1 修音（规则版逐句音高/节奏修正）

**现状锚点**：P2-2 的 noteScore（目标音符）；`prepareStems` 人声轨；结算页。

**方案**

1. 新增 `src/karaoke/record/pitchCorrect.ts`（纯 Float32Array DSP，node 可测）：
   - **音高**：按 noteScore 逐音符区域做 PSOLA 式基音同步重采样，向目标 midi 拉，
     强度 0…1 线性混 dry/wet；共振峰近似保持（谱包络按原信号 LPC 或简单 cepstral  lifter
     校正——首版用「移调后按原谱包络滤波」近似，写明近似）。
   - **节奏**：句内 WSOLA 时值伸缩（±15% 内），把句内元音起音拉向目标拍点。
2. 离线只在结算跑：`prepareStems` 之后、链之前插入可选修正段；参数
   `{strength, perLine: boolean[]}` 会话态。
3. UI：结算页「修音」强度滑杆 + 逐句勾选列表（WeSing 逐句选修形态）；默认关。
4. 神经版（数据飞轮）不在本批，记录于 §16.5。

**新增文件**：`record/pitchCorrect.ts`。
**修改文件**：`karaokeRecorder.ts`/`mixStems.ts`（插入点）、`karaokeTake.ts`、`KaraokeStage.tsx`、i18n ×3。
**登记点**：无。
**测试**：`pitchCorrect.test.ts`（正弦 ±2 半音 → f0 达标、长度不变、包络近似保持；
WSOLA ±15% 长度正确、无爆音）。
**验收**：强度 ≤0.5 听感自然度可接受；逐句开关生效；关掉时 bit-exact 旧路径。
**风险**：PSOLA 对气声/转音失效——只修正 clarity 高的音符区域，其余保留；工程量大，
本批只交付音高修正，节奏伸缩若验收不达标拆下一批（记录，不硬塞）。

---

### P3-2 MV 导出 + 多格式成品

**现状锚点**

- `electron/alphaExport/exportFfmpeg.cjs`：ffmpeg 解析/能力探测（透明视频导出在用）。
- `electron/transcode/service.cjs`：音频转码运行时。
- `electron/main.cjs:8051` `karaoke-save-take`；`preload.cjs:342`。
- `MvBackgroundPanel.tsx`：MV 背景选择已有。

**方案**

1. **MV**：新增 `src/karaoke/export/mvRecorder.ts`——结算预览播放时
   `canvas.captureStream(30)`（歌词+背景画布，复用舞台渲染）+ 成品音频经
   MediaStreamDestination 合流 → MediaRecorder webm；停止后交主进程 ffmpeg remux mp4
   （复用 alphaExport 的 resolver；无可用 ffmpeg 时交付 webm 并提示）。
2. **多格式**：新增 IPC `karaoke-export-take`（first-party）：收 WAV bytes + 目标格式
   （wav/aac/mp3）+ 干声标志，主进程经 transcode/ffmpeg 编码，save dialog 落盘。
   干声 = vocalClip 单独 WAV。
3. UI：结算页「导出」菜单（格式 + MV + 干声）；命令面板 `karaoke-export` 打开结算导出区。

**新增文件**：`export/mvRecorder.ts`、`export/ExportMenu.tsx`、`electron/karaokeExport.cjs`。
**修改文件**：`main.cjs`（接线一行）、`preload.cjs`、`KaraokeStage.tsx`、i18n ×3。
**登记点**：IPC `karaoke-export-take` → ipcChannels.mjs first-party；无新存储键
（ffmpeg 路径复用现有 `video_export_ffmpeg_path`）。
**测试**：导出参数/格式映射纯函数单测；MV 与编码真机验证（probe）。
**验收**：MV 歌词与音频同步；aac/mp3 可播；干声导出正确；无 ffmpeg 时优雅降级。
**风险**：canvas 捕获含主题/字体差异——MV 用舞台当前渲染，所见即所得，写明。

---

### P3-3 native 音频模块（条件项）

**触发条件**：P1-3 实测独占档往返仍 >40 ms 且用户反馈耳返不可用。不达标不立项。

**方案（spike 先行）**

1. spike：N-API addon（miniaudio，WASAPI exclusive / IAudioClient3 raw）主进程双工
   采集+耳返，环回测往返；产出报告再决定全量。
2. 全量：主进程 ring buffer → 渲染进程经 IPC/SharedArrayBuffer 取帧供评分；
   耳返链 native 侧复刻 VOCAL_CHAIN_PARAMS；现有 Web Audio 路径保留为 fallback。
3. 构建：addon 预编译按平台分发（参照 ffmpeg runtime slot 模式），不要求用户本机编译。

**新增文件**：`electron/nativeAudio/`（spike 起）。
**登记点**：新 IPC first-party；构建脚本与 packaging 登记。
**验收**：往返 <20 ms；典型硬件无 xrun；fallback 无缝。
**风险**：维护成本最高的一项——只在触发条件成立时做；Chromium 不支持 ASIO，此为 Windows
<20 ms 唯一路径（§16.5）。

---

## 2. 批次、依赖与审查节奏

每批 = 一个 PR / 一个完整功能，收尾按 `development-workflow` 派**独立子代理**审查一次，
逐条核实修复，最多连续两轮。批内中间修改只自检（typecheck / dedicatus / lint / 相关单测）。

| 批 | 内容 | 依赖 | 预估 |
| --- | --- | --- | --- |
| B1 | P0-1 校准+补偿、P0-3 美化链、P0-4 总线/声伴比 | 无 | 4–6 人日 |
| B2 | P0-2 升降调、P1-1 采样率、P1-2 混响 | B1（链参数真源） | 4–6 人日 |
| B3 | P1-3 独占/合并、P2-3 降噪、P2-4 收音检测 | B1（校准复用） | 4–6 人日 |
| B4 | P2-1 自动对齐、P2-2 逐字对齐 | B1、B2（率统一） | 5–8 人日 |
| B5 | P2-5 智能伴唱、P2-6 preset、P2-7 打分 | B1（P0-3 链）、B4（noteScore） | 5–8 人日 |
| B6 | P3-1 修音、P3-2 导出 | B4（noteScore）、B2 | 6–10 人日 |
| B7 | P3-3 native（条件） | B3 实测报告 | spike 2–3 人日 |

硬依赖说明：P0-3 的参数真源是 P2-6 preset 化的前提；P2-2 noteScore 是 P3-1 与 P2-7 的目标来源；
P0-1 的 `estimateOffsetMs` 被 P1-3 往返测量复用；P1-1 率统一是 P3-2 导出与 P2-1 包络对齐的前提。
批内事项可并行开发，但合入顺序按上表。

每批交付报告按 development-workflow §7：改了什么（文件:行）、跑过的验证、审查轮次与中/高
条目处理、未验证部分直说。提交只在用户要求时做，中文 Conventional Commits。

---

## 3. 全局约束（每批都守）

- **边界**：`services/stores/utils/types` 不运行时 import components；karaoke 功能代码集中在
  `src/karaoke/`，worklet/播放端改动在 `src/services/stemMixer/`；不在 `App.tsx` 加分支。
  新违规不进 `dev/dedicatus/baseline.json`。
- **热路径**：worklet 音频线程不分配；React 侧只在离散变化/100 ms 节流更新（P2-4/P2-5 明确）。
- **i18n**：所有新 UI 文案三份 `en/zh-CN/in`；主进程新文案含手写 zh-TW
  （`traditionalMainProcessText.test.ts` 核对）。
- **存储键**：新键追加 `dev/dedicatus/storageKeys.mjs`（D507）；store 快照 D501 同步；
  已发布键不改名。功能性设置不进外观导入导出，`appearanceDestinations.mjs` 写明去向（D511）。
- **IPC**：新通道先登记 `ipcChannels.mjs`（D605）first-party + 原因，经守卫工厂。
- **命令面板**：经 `commandFactories.ts`；三份 i18n + 中英文关键词（拼音构建期生成）；
  需重启/危险的不给 executeShortcut。
- **控件/图标**：设置页 kit、别处 CustomSelect、lucide-react；弹窗用 Sheet/ConfirmDialog。
- **复用**：分词 `wordSegmentation`、grapheme `graphemeTiming`、errorText、storagePrimitives、
  db 缓存、ffmpeg resolver/transcode——不造第二套。
- **注释**：不删不改 `@note`；新文件导入行后写一行文件说明；复杂函数一句注释。
- **格式**：4 空格、单引号、LF、末尾换行；平台相关库钉版本（新依赖如 WASM 移调/IR 资产 likewise）。
- **测试**：纯逻辑进 `test/unit/karaoke/`；真机测量进 `test/manual/karaoke-mic-probe/` 同族；
  不为听感加浏览器截图测试（testing-strategy）。
- **生成文件不手改**：CODEMAP / folium.d.ts / api.md 改源头跑脚本。

---

## 4. 风险登记（跨批）

| 风险 | 影响 | 缓解 |
| --- | --- | --- |
| 独占模式占用设备/采样率不匹配 | 其他应用无声、耳返失败 | 设置明示 + 重启确认 + 失败退回共享 + 实测报告 |
| 粒状移调瞬态涂抹 | 升降调音质 | 验收 ±2 听感；不达标升级 SoundTouch（接线不变） |
| IR 许可证 | 法务 | 只选可再分发来源，LICENSE 入库 |
| 校准 UX 摩擦 | 用户跳过 → 成品仍偏 | 首次一次性提示 + 自动对齐兜底（P2-1） |
| 强制对齐误配（拖腔/说唱） | 逐字/评分错 | 能量起音保守权重 + 多风格抽测 + 退回行级 |
| 修音自然度 | 电音感 | 强度默认关、≤0.5、只修高 clarity 区域 |
| native 模块维护 | 长期成本 | 条件触发 + spike 先行 + fallback 保留 |
| 降噪默认关后噪杂环境体验 | 用户抱怨 | 'gate' 推荐提示 + 'rnnoise' 保留 |

---

## 5. 验收总表（对齐 §16）

- 成品人声/伴奏偏移 <35 ms（校准后，probe 实测）。
- 成品与耳返同 preset A/B 音色/动态一致。
- 成品 −14±1 LUFS、峰值 ≤−1 dB、无硬削波。
- 同率路径 bit-exact；48k 导出；无新增混叠。
- 独占档环回往返实测报告（目标 <40 ms）。
- 升降调 ±5 可闻、时长不变、评分同步。
- 自动对齐合成 ≤5 ms；逐字对齐 ~80 ms。
- 5 preset 可分、切档 <100 ms；智能伴唱 ~400 ms 响应不泵动。
- MV 同步、多格式可播、干声正确。