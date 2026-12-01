# K 歌耳返往返 / 成品偏移实测报告（2026-11-30）

对应 `docs/karaoke-completion-audit.md` §2.1–2.2：P0-1 成品偏移 <35 ms、P1-3 独占档往返 <40 ms，以及 P3-3 是否立项的触发判定。

## 1. 测量环境与方法

- Windows，Electron 43.7.5 / Chromium（应用调试版常驻，CDP 端口 9223）；48 kHz。
- 麦克风：`Default - 麦克风 (MCHOSE V9 Turbo+)`，采集能力 `latency.min = 10 ms`，48 kHz / 单声道。
- 共享（默认）档：直接在常驻调试程序里用 CDP 求值；曾用 `test/manual/karaoke-mic-probe/cdpRoundTrip.js` 发 1.6 秒低音量 click 尝试声学环回，未收到回声（见 §4）。
- 独占档：常驻实例的主进程早于 B3 的 IPC 改动，`karaoke-exclusive-audio-get` 尚未注册；改用隔离 Electron 实例（`test/manual/karaoke-latency-report/outputLatency-main.cjs --exclusive`）加同一个 Chromium 开关 `enable-exclusive-audio` 测量，不碰用户正在用的实例。
- 输出延迟取**真在出声时**的 `AudioContext.outputLatency`：无输出流时 Chromium 报 0，不能当真值（脚本连续采样 12 次，50 ms 一次）。
- 原始输出：`test/manual/karaoke-latency-report/{shared,exclusive,acoustic-cdp}.json`。

## 2. 共享 / 独占输出延迟

| 档位 | `baseLatency` | `outputLatency`（12/12 次） | 采集能力延迟 | 估算往返 |
| --- | ---: | ---: | ---: | ---: |
| 共享（默认，常驻实例） | 10.00 ms | **42.00 ms**（min=median=max） | 10 ms | **≈52 ms** |
| 独占（`--enable-exclusive-audio`） | 5.33 ms | **128.00 ms**（min=median=max） | 10 ms | **≈138 ms** |

独占档把 `baseLatency` 从 10 ms 降到 5.33 ms，但 `outputLatency` 反而从 42 ms 涨到 128 ms。本机输出后端在独占模式下选了更大的硬件缓冲，净效果**更差**。两条都不满足 P1-3 的「<40 ms 往返」；相对差异说明「开独占就一定更低延迟」的假设在本机不成立。

共享 context 与独立 context 的 `baseLatency` 都是 10 ms（CDP 在常驻实例上分别建 `interactive` 与默认 context 实测）；共享方案省掉的是一整层 `AudioContext` 输出缓冲（48 kHz / 128 帧约 2.67 ms），不是数量级的差别。

## 3. 成品偏移

当前 profile 的 `folia_karaoke_latency_calibration` 为空，没有按输入×输出设备保存的环回校准值；`useKaraokeMonitor` 因此走驱动估计：

```
delayMs = captureMs + max(outputMs, baseMs) = 10 + max(42, 10) ≈ 52 ms
```

**注意这里容易读错的一处**：52 ms 是「补齐量」，不是「成品里的人声还差 52 ms」。设备真延迟如果是 52 ms，按 52 ms 回移之后成品就是齐的。判断成品是否错位要看**补偿之后的残差**，见下面的离线实测。

已有两条 take 的 `take.json` 里 `delayMs` 都是 0（合成/回归数据），不能用来验证成品对齐。

### 3.1 成品残差（离线端到端实测）

没有真机录音也能量残差：用应用自己的模块把整条链路跑一遍——`estimateOffsetMs` 校准 → `buildVocalTrack` 按 −delay 平移 → 可选 `estimateAlignment` 补残差。信号取 40 s 唱句（0.5 s 起音、每句基频不同）、亚毫秒小数时延（带插值）、±0.02 % 采样时钟漂移、−12 dB / 40 ms 房间拖尾、底噪 −20 至 −40 dB；7 档延迟 × 3 档信噪比 × 3 次 = 63 组。残差用 1 ms 包络互相关 + 抛物线插值（≈0.1 ms 分辨率）量。

| 指标 | 均值 | 标准差 | 绝对最大 | P95 绝对值 |
| --- | ---: | ---: | ---: | ---: |
| 校准误差（测得 D̂ − 真值 D） | −0.09 ms | 0.33 ms | 0.60 ms | 0.50 ms |
| 校准后成品残差 | −5.29 ms | 4.18 ms | 12.72 ms | 11.44 ms |
| 再加自动对齐后 | 0.76 ms | 3.18 ms | 10.01 ms | 5.80 ms |

明细在 `docs/karaoke-latency-measurements.json`，复跑见 §7。

读法：

1. **校准本身够准**：1 ms 分辨率下误差 ≤0.6 ms，`estimateOffsetMs` 没有系统偏差。补偿模型不是短板。
2. **校准后那 −5 ms 来自时钟漂移**，不是公式错。±0.02 % 的采样时钟差在 40 s 里累积 ±4 ms，单一整曲平移只能补平均值、补不掉两端，全曲相关峰落在漂移区间的中点，于是留下 −5 ms 的偏置。
3. **自动对齐把它收回 0 ±3 ms**，剩下的是它自己的检索粒度（10 ms hop，与 P2-1 约定一致）。这个量级低于人耳对「人声和伴奏错位」的辨识阈值（约 15–20 ms）。
4. 所以 P0-1 的「成品偏移 <35 ms」在这条链路上是**满足**的（残差 ≤13 ms，绝对最大也在 35 ms 以内）；不满足的是「不校准时的默认估计」精度，而那要靠 §4 的校准流程解决。


## 4. 声学环回尝试（未成立）

`cdpRoundTrip.js` 用真实麦克风采 1.88 秒、同时经默认输出播放 7 个 4 ms / 1 kHz click，再用应用自己的 `estimateOffsetMs` 口径互相关。结果：录到信号 RMS 0.00047，相关系数 0.0006，`echo.found = false`。第二次用应用同款参数（6 个 1 kHz / 5 ms 脉冲、−6 dBFS、间隔 250 ms）复测：录回峰值 0.0045（≈ −47 dBFS，接近底噪），估出的 420 ms 是噪声假峰。

原因是**封闭式头戴耳机**：播放的声音被挡在耳罩里，麦克风收不到自己的输出。这不是配置问题，是这类设备的物理限制，意味着默认设备是封闭耳麦的用户点「校准」必然得到 `calibrateNoSignal`。同一次测量里麦克风报告的采集延迟是 10 ms、`getSettings()` 显示 AEC/NS/AGC 均已按要求关闭，链路本身没有问题。

隔离实例里的系统环回（`test/manual/karaoke-latency-report/probe.html`）同样失败：`chromeMediaSource: 'desktop'` 取不到音频轨；改用 Electron 的 `setDisplayMediaRequestHandler({ audio: 'loopback' })` 后仍是 `Could not start audio source`。样式上属于桌面采集权限/后端限制，不是音频链路本身的问题。

因此校准按钮至少要做两件事：失败时明确告知「封闭耳机测不到、请用外放或开背耳机」，并引导到自动对齐（P2-1）兜底，而不是让用户反复点。


## 5. P3-3 触发判定

**不立项（暂缓），并把「真机环回报告」保留为 P0-1/P1-3 的验收阻塞项。**

理由：

1. 唯一可复现的独占档实测比默认档更差（128 ms vs 42 ms），没有证据支持上 native 音频栈能达标；
2. 共享/独立 context 只差一个输出缓冲（≈2.67 ms），合并策略已经拿到这部分收益；
3. 成品残差实测 0 ±3 ms（§3.1），补偿链本身不需要新机制；缺的是「拿到设备真延迟」这一步，靠校准与自动对齐解决，不靠换后端。

若后续有线环回实测仍 >40 ms，重新打开 P3-3，并先验证独占硬件缓冲是否可配置——否则 native 改动无法解决本机后端选大缓冲的问题。

替代 P3-3 的三条小任务（有明确验收，风险低）：

| 动作 | 理由 | 验收 |
| --- | --- | --- |
| 独占开关显示上次实测值并给退路 | 实测 128 ms 比共享档差 3 倍，桌面设置那行「降低延迟」的提示与实测相反 | 开开关时显示实测读数；无收益时提示退回共享档 |
| 校准失败引导到自动对齐 | 封闭耳麦环回必失败（峰值 0.0045） | `calibrateNoSignal` 说明「改用外放/开背耳机」，并提示自动对齐可兜底 |
| 耳返面板显示当前往返 | 52 ms 是「感知延迟」的根源，要可见可解释 | 显示 `outputLatency` + 采集 `latency` 实时读数，>40 ms 时提示换设备 |

原有的「WASAPI 事件驱动 + 最小周期」先不做：要替换 Chromium 音频后端，风险和工时都远超收益，而实测显示瓶颈可能就在这只 USB 耳机的驱动周期上。

## 6. 复跑

```bash
# 常驻实例（需已运行且带 CDP 9223）
node launcher/cdp.mjs eval "$(cat test/manual/karaoke-mic-probe/cdpRoundTrip.js)"

# 隔离实例，两档输出延迟
env -u ELECTRON_RUN_AS_NODE ./node_modules/.bin/electron --no-sandbox \
  test/manual/karaoke-latency-report/outputLatency-main.cjs
env -u ELECTRON_RUN_AS_NODE ./node_modules/.bin/electron --no-sandbox \
  test/manual/karaoke-latency-report/outputLatency-main.cjs --exclusive
```

Windows 上的等价写法（本项目实际在 Windows 跑）：

```powershell
# 成品残差：离线链路，7 档延迟 × 3 档信噪比，写 docs/karaoke-latency-measurements.json
node --experimental-strip-types test/manual/karaoke-latency-report/measure-offset.mjs

# 两档输出延迟（隔离实例，不碰应用 profile）
.\node_modules\electron\dist\electron.exe test\manual\karaoke-latency-report\exclusive-main.cjs
.\node_modules\electron\dist\electron.exe test\manual\karaoke-latency-report\exclusive-main.cjs --exclusive
```

`exclusive-main.cjs` 用 `timingSnippet.mjs` 里的同一段采样代码，等 600 ms 让设备起流后再连采 24 次；这是之所以能读到 42 ms / 128 ms 而不是 0 的原因。

## 7. 未覆盖

- **真机声学往返**：封闭耳麦测不了（§4），需要外放或开背耳机。报告里的「往返」是软件可报告部分，不含 AD/DA 与驱动内部缓冲。
- **蓝牙档**：本次设备是有线 USB。蓝牙会再加 100–200 ms，属于另一个量级；要做应在 `monitorWirelessBlock` 的既有拦截上补实测。
- **独占在不同设备上的表现**：128 ms 可能只是这只耳机。要判定独占开关有无意义，至少要在 3 只设备上各测一次。
