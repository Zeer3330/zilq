# 卡拉 OK 麦克风处理探针

量化 Chromium 音频处理链（AEC / NS / AGC）对近端人声的影响，以及耳返信号回采时 AEC 的自消除行为。
用 Chromium 的 fake 音频设备喂一段合成人声，不占用真实麦克风。

## 跑法

```bash
cd test/manual/karaoke-mic-probe
node gen-wav.cjs   # 生成 voice.wav（10 秒，谐波 + 音节包络 + 气声）
node run.cjs       # 约束矩阵：off / aec / ns / agc / default，写 report.json
node swap.cjs      # 录制中 applyConstraints 是否生效、是否打断 MediaRecorder
node loop.cjs      # 耳返回采对照，写 loop.json（会短暂播放合成音）
node analyze.cjs   # 分析 loop.json：被压帧的绝对电平与时间分布
```

依赖 devDependency 里的 `playwright` 与本机 `node_modules/electron`。脚本内部已清掉
`ELECTRON_RUN_AS_NODE`，不需要手动处理。

## 各脚本在测什么

- `run.cjs`：同一声源分别以五种约束采集 4 秒，逐帧比较电平。基线是三项全关。
  `eatenRatio` 是有声帧中被压低 12dB 以上的比例。
- `swap.cjs`：先开录，再 `applyConstraints` 反向改 AEC/NS/AGC，看 `getSettings()` 变不变、
  `MediaRecorder` 会不会停。判定"能不能中途切处理策略"。
- `loop.cjs`：把 mic 接到 `destination`（耳返），同时采集同一条 track。AEC 的参考信号
  就变成自己的人声，模拟"外放 + 耳返"。`gain` 为 0 的一组是对照。
- `analyze.cjs`：判断被压的帧是气声尾（raw < -40dBFS，听不出来）还是音节主体
  （raw ≈ -15dBFS，就是吞字）。

## 已知边界

fake 源是稳态合成音，比真人声更机械，AEC3 的语音检测可能反应过度。数字用来比较
不同约束之间的相对差异，绝对值需要真机复测。
