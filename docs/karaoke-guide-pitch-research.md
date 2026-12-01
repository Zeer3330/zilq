# K 歌引导音准：GitHub 调研与规则总结

日期：2026-11-29

## 1. 调研范围

这次不是泛泛地找“音高检测库”，而是只围绕一个具体问题：

> 已知歌词时间轴和原唱人声分轨，怎样生成一条**只在真唱处出现、连贯、可评分**的引导音准线，且不会被伴奏分轨误差和短促误判污染？

主要参考了以下项目（星数为检索时快照，会变化）：

| 项目 | 星数量级 | 与本文相关的点 |
| --- | --- | --- |
| [UltraStar-Deluxe/USDX](https://github.com/UltraStar-Deluxe/USDX) | ~1.3k | 曲谱是人工/工具生成的 note 行；评分只看音名与节拍，不要求绝对八度。 |
| [rzru/nightingale](https://github.com/rzru/nightingale) | ~1.1k–1.6k | 用 UVR/Demucs 分人声，WhisperX 做词级时间；引导人声与评分、延迟补偿、缓存分层。 |
| [BWagener/UltraSinger](https://github.com/BWagener/UltraSinger) / [rakuri255 fork](https://github.com/rakuri255/UltraSinger) | 小众但针对性强 | 分轨后用 CREPE 自动打谱；说明音高模型输出必须再做音符化后处理。 |
| [marl/crepe](https://github.com/marl/crepe) | 经典基准 | Viterbi smoothing、confidence、silent-region 处理；argmax 会带来 double/half frequency errors。 |
| [librosa.pyin](https://librosa.org/doc/main/api/generated/librosa.pyin.html) | 事实标准 | 概率阈值 + Viterbi 联合估 F0 与 voiced flag；用转移率约束不许乱跳。 |
| [spotify/basic-pitch](https://github.com/spotify/basic-pitch) | ~4k | 帧激活 → note events 的后处理参数：onset/frame threshold、最小音符长度。 |
| [torchcrepe](https://github.com/techthiyanes/torchcrepe) | CREPE 的 PyTorch 实现 | 明确给了 median filter、threshold、Silence、Viterbi 的组合顺序。 |
| [Muisa 识别研究文档](https://github.com/Mike-Leo-Smith/Muisa/blob/master/docs/RECOGNITION_RESEARCH.md) | 工程方法参考 | 区分 voiced coverage、false alarm、octave error；强调 offline/causal 不能混为一谈。 |

## 2. 开源项目里的共同规律

### 2.1 先决定“有没有声”，再谈“音高是多少”

CREPE 提供 confidence 与 `predict_voicing(confidence)`；torchcrepe 更进一步：

```python
periodicity = torchcrepe.filter.median(periodicity, win_length)
pitch = torchcrepe.threshold.At(0.21)(pitch, periodicity)
periodicity = torchcrepe.threshold.Silence(-60)(periodicity, audio, sr, hop_length)
```

含义是：**低置信度、静音段里的 F0 数字没有意义**。CREPE README 还特别指出，模型没在纯静音上训练，静音区反而可能给出高置信度的音高。

对应到我们的问题：人声分轨里混入的伴奏残响，即使 YIN 给出了一个 midi，也不等于“原唱在这里唱了一个音”。必须先过 voiced gate。

### 2.2 连续性用“状态解码”解决，而不是逐点投票

pYIN 的关键是：先生成候选 F0 和概率，再用 Viterbi 找最可能的序列，并用 `max_transition_rate`、`switch_prob` 控制跳变和 voiced/unvoiced 切换。CREPE 的 Viterbi 也被明确用来惩罚大音高跳变，抑制 double/half frequency errors。

这条规律对 K 歌引导线的启示是：**孤立的、和前后都不连续的短点，大概率就是错误**，应该被归到局部主线或删除，而不是原样保留。

### 2.3 音符的最小长度和 onset/frame 双阈值

Basic Pitch 的默认后处理参数很能说明问题：

```python
DEFAULT_ONSET_THRESHOLD = 0.5
DEFAULT_FRAME_THRESHOLD = 0.3
DEFAULT_MINIMUM_NOTE_LENGTH_MS = 127.7
```

也就是说，一个“音”不仅要帧上有响应，还要有 onset 能量，并且短到约 128 ms 以下的碎片会被视为噪声。我们当前用 3 帧 / 25 fps = 120 ms 作为最小音符长度，和这个量级一致。

### 2.4 八度错误是正常现象，评分要八度无关

UltraSinger 对 USDX 评分的说明很直接：USDX 不关心绝对音高，只要求在 A–G 的音级范围内就算命中；这也是为了让男声唱女声歌、女声唱男声歌都能玩。Nightingale 也提供 key/tempo 调整。

所以：

- **评分层**：用 `foldSemitones` / 音级比较，低八度唱同一旋律应判准。
- **显示层**：可以把实时人声折叠到引导线附近，但不要把真实的大跳压平。

### 2.5 歌词时间轴只能决定“允许出音”，不能决定“音高是多少”

Nightingale 把人声分离、词级歌词对齐、评分分成独立阶段；USDX 的 note 行本身就是谱面输入。两者都没有用歌词文本去“猜一个音”。

因此最稳的语义是：

```text
引导音 = 人声分轨在该时刻确有可靠基频
       ∧ 该时刻落在正文歌词的时间窗内
```

歌词的用途只有两个：作为闸门、作为行/字标签。署名、标题、歌曲信息行不算歌词。

### 2.6 尾音要按声带结束截断，而不是按歌词标记截断

歌词文件里的一个字最后一个音可能写得很长，但原唱实际早就收音了。若把人声帧对齐到歌词终点，就会把尾音拖成一长条假音。正确做法是：

```text
note.end = min(人声实际结束时刻, 歌词字结束时刻)
```

### 2.7 评估要分开看“覆盖率”和“误报率”

Muisa 文档强调：accepted precision 必须配 voiced coverage；还要单独看 octave errors、voicing false alarm、false notes/min。只调“图看起来顺”很容易把真音也抹掉。

## 3. 对当前实现的映射

当前 `src/karaoke/pitch.ts` 的处理链：

```text
人声帧 midi/clarity/energy
  → 能量门限                 RMS 低于全曲中位能量的 35% → unvoiced
  → notesFromGuide           帧切段：断声 / 音高跳变
  → repairShortOutliers      前后离群归位（含单侧邻居）
  → dropSparseNotes          孤立残帧删除
  → dropOffKeyClusters       整簇远离全曲音域的噪声删除
  → 正文歌词闸门             标题/署名行不算
  → viterbiSmoothNotes       轻量音符级 Viterbi：最大转移率约束 + 观测代价
  → dropShortNoiseClusters   一两个短音且附近无长音 → 整簇删除
  → snapToLocalPitch         短点离局部主线 ≥8 半音 → 归位
  → fillLocalGaps            连贯线缺一格 → 补中间值
```

对应调研结论：

| 调研规律 | 当前实现 |
| --- | --- |
| 先 voiced gate 再给音高 | `clarity > 0.45 && midi > 0`、逐帧 RMS 门限、最小 3 帧 |
| 能量门限 | `guidePitchRun` 只读人声一轨并缓存逐帧 RMS；低能量残帧不出音（单 reader，分析最快） |
| 合成跑分 | `npm run benchmark:karaoke-guide` 跑 5 组合成 fixtures，输出 coverage / false notes/min / octave error / voicing FA / RPA@50 |
| 最短音符长度 | `MIN_NOTE_FRAMES = 3`（120 ms） |
| 时间连续性 | `repairShortOutliers`、`snapToLocalPitch`、`viterbiSmoothNotes`（最大转移率 16 半音/秒） |
| 局部稳健统计 | 时长加权中位数，窗口 ±2 s |
| 离线指标 | `src/karaoke/metrics.ts`：coverage / false notes per minute / octave error / voicing false alarm / RPA@50 |
| 帧级概率解码 | `viterbiDecodeFrames`：半音状态 + unvoiced 状态 + 最大转移率 8 半音/秒，缓存前解码 |
| 歌词作为闸门 | `actualLyricLines` + `gateNotesByLyrics`，单行署名也能跳过 |
| 尾音按人声截断 | `end = min(vocalEnd, lyricEnd)` |
| 八度无关评分 | `scoring.ts` 的 `foldSemitones` |
| 音符后处理 | merge / drop short cluster / fill gap |

## 4. 完整规则：四层判定体系

总原则：

```text
引导音 = 人声可靠
       ∧ 正文歌词允许
       ∧ 局部时间连续
       ∧ 音符结构合理
```

任一层不满足时，宁可空着，也不要画一个看似合理、实则跟伴奏或歌词猜出来的音。

### 第 1 层：信号可信层（音频）

**输入**：vocal stem、采样率、逐帧 midi / clarity / RMS。

| 判定 | 阈值建议 | 动作 |
| --- | --- | --- |
| 静音 / 低能量 | RMS 低于自适应噪声门限，或低于 -50 dBFS | 该帧 unvoiced，不产生音符 |
| 周期性不足 | YIN clarity ≤ 0.45 | 该帧 unvoiced |
| 频率越界 | f0 < 70 Hz 或 > 1100 Hz | 丢弃 |
| 八度候选 | f0 与局部中线的差接近 ±12 半音 | 显示前折回局部八度；评分层用八度无关比较 |
| 最短连续有声 | < 3 帧（120 ms） | 不成音 |
| 断声容忍 | 空洞 > 1 帧（40 ms） | 切断成两个音 |

这一层对应 CREPE/torchcrepe 的 silence threshold + confidence threshold + median filter，以及 pYIN 的 voiced flag。它解决的是“人声分轨里有数字，但不等于原唱真的唱了”。

### 第 2 层：歌词闸门层（存在性）

**输入**：第 1 层的 voiced 音符 + 歌词行/字时间。

1. 只认正文歌词：用 `detectLeadingStaffBlock` 排除标题、歌手、作词作曲、发行信息等；没有正文歌词时整条带为空。
2. 音符必须与某个正文歌词字时间窗重叠 ≥0.04 s，才允许出现。
3. 音符终点取 `min(人声实际结束, 歌词字结束)`，起点取 `max(人声开始, 歌词字开始)`；歌词尾音写得再长也不拉长人声。
4. 闸门只决定“能不能出音”，绝不决定“音高是多少”。
5. 前奏、间奏、纯伴奏段即使有 vocal-stem 残响，也不出音。

这就是用户规则 1 的准确版本：**歌词 ∧ 人声可靠帧 → 允许出音，但时长由人声决定**。

### 第 3 层：局部连续性层（修正）

**输入**：第 2 层留下的音符。

1. 先算局部主线：以每个音符为中心取 ±2 s，只用时长 ≥0.25 s 的邻居做**时长加权中位数**；上下文总时长不足 0.6 s 时不修。
2. 短点偏离主线 ≥8 半音、自身时长 ≤0.45 s → 归位到主线。
3. 连续 1～2 个点、总时长 ≤1.2 s、前后两侧都离它 ≥6 半音 → 归位到前后中位数。
4. 句首/句尾只有一个邻居时：偏离 ≥12 半音且时长 ≤0.4 s 才归位。
5. 保护真实跳进：长音不动；夹在前后不同音高之间、距离两边都不够远的不动；真实八度换段不按全局均值压平。
6. 评分阶段统一用 `foldSemitones`，降八度唱同一旋律仍算准。

这是用户规则 2 的准确版本，但要区分三种情况：

| 画面现象 | 动作 |
| --- | --- |
| 前后同音高，中间短空档 | 补一格 |
| 短点远离局部主线 | 把点归位到主线 |
| 真实跳进 / 转调 | 不动 |

“连贯的线必然缺一个”只适用于第一种，不能推广到全部离群点。

### 第 4 层：音符结构与评估层（补齐 / 删除 / 验证）

**输入**：第 3 层修正后的音符。

1. 相邻音差 <0.95 半音、间隔 ≤0.3 s → 合并成同一台阶。
2. 局部补缺：前后音差 ≤2 半音、空档 0.12～0.8 s、两边音符都 ≥0.12 s → 补中间值。
3. 孤立残帧删除：音符 <0.16 s，且 0.5 s 内没有同音区邻居 → 删除。
4. 短噪声簇删除：1～2 个音符、每个 <0.3 s、附近 2.5 s 内没有 ≥0.4 s 的正常音符 → 整簇删除。
5. 离调短簇删除：整簇偏离全曲时长加权中位音 ≥12 半音，且簇跨度 ≤1.5 s → 删除。
6. 评估必须同时看：
   - voiced coverage（歌词处有多少被覆盖）；
   - false notes/min（无歌处冒出多少音）；
   - octave error rate（八度判错比例）；
   - RPA@50 cents（音高偏差）。

这一层是用户规则 3 的准确版本，但补了两个约束：**附近有没有正常长度的音**，以及**是否偏离局部主线**。只看“一两个短音凑一起”会误删真实的短字或装饰音。

### 用户三条规则在体系中的位置

| 用户规则 | 所在层 | 评价 | 需要补的条件 |
| --- | --- | --- | --- |
| 歌词 ∧ 人声有音才画 | 第 2 层 | 合理，是必要条件 | 第 1 层的可靠度；歌词要排除信息行；尾音按人声截断 |
| 离群点补到缺失点 | 第 3、4 层 | 方向对，但“必然缺一个”过强 | 区分补缺 / 归位 / 真实跳进；用时长加权局部主线 |
| 短簇判噪声 | 第 4 层 | 对前奏和尾音噪声很有效 | 加附近长音锚点和主线偏离度，避免误删短字 |

## 5. 可用标注谱与数据集：真实曲库跑分可行性

GitHub 和公开学术资源里确实有可用来源，分三类：

### A. UltraStar 歌库（最接近 K 歌场景）

- [`UltraStar-Deluxe/songs`](https://github.com/UltraStar-Deluxe/songs)：CC / Public Domain 歌包，每首歌有 `song.txt`（逐字时间 + 音高）、音频和许可文件。星数不多但格式最贴当前系统。
- [`rakuri255/UltraSinger`](https://github.com/rakuri255/UltraSinger)：能从音频自动生成 UltraStar 谱面，但这是机器估计，不适合作为 ground truth，只适合造“待人工校验的初稿”。
- `tone-deaf-tools` 等工具可 normalize / edit UltraStar txt。

可行性：**高**。只要写一个 USDX txt parser，把 `start,end,pitch,text` 转成内部 `Line`/note event，就能拿现成歌库做真实音频跑分。许可清晰，格式稳定。

### B. 有人工标注的歌声数据集

- [MIR-1K](https://www.selectdataset.com/dataset/e32f51eb50991fb4ff615e6cb33529a5)：1000 段 4–13 秒华语卡拉 OK，人声/伴奏左右声道分离，人工标注半音级 pitch contour、voicing、歌词。经典基准。
- [DALI](https://github.com/gabolsgabs/DALI)（~382 stars）：5358 段音频，带时间对齐的歌词与旋律音符；最初来自 K 歌玩家标注，再用 teacher-student 扩展。规模大但有自动生成成分，需筛选。
- [GTSinger](https://github.com/AaronZ345/GTSinger)（~535 stars，NeurIPS 2024）：多语种、多唱法 singing corpus，带 music score；偏歌声合成研究，标注质量好但接入成本高。
- [MedleyDB](https://github.com/marl/medleydb)：多轨 + 旋律 F0 标注；GitHub 仓库只有工具，完整数据在 Zenodo，MedleyDB 2.0 解压约 62 GB，需要申请访问。

可行性：**中**。MIR-1K 片段短、标注直接；DALI 规模大但要处理自动标注噪声；MedleyDB 质量高但数据和体积门槛高。

### C. 只有分轨、没有音高标注

- MUSDB18：150 首歌，vocals/drums/bass/other 四轨；适合验证分轨与 SNR 门限，不能直接当音准 ground truth。

结论：**当前环境可以做真实曲库批量跑分**，最省事的路径是接 UltraStar 歌库；若要严格学术级评估，再接 MIR-1K 或 MedleyDB。

## 6. UltraStar 真实曲库接入（当前已实现）

- `src/karaoke/usdxSong.ts`：解析 `song.txt` / `duet.txt` 的 header、1/4 拍时间、逐字歌词和 MIDI 音高，输出内部 `Line[]` 与参考 note events。按真实谱面格式处理了相对 C4 的负 pitch、`- start end` 换行标记、`*` 金音符前缀和 `~` 延续音节。已有单测覆盖。
- `npm run benchmark:usdx -- <songDir> [guideDir]`：递归扫描歌库，逐曲用 `buildPitchEnvelope()` 生成音符，用 `metrics.ts` 输出 coverage / false notes/min / octave error / voicing false alarm / RPA@50 并汇总。
- 每首歌需要一个 `guide.json`（可由当前应用分析后从 CDP 导出）：`{ midi:number[], clarity:number[], energy?:number[] }`。导出示例：

```bash
node launcher/cdp.mjs eval "(async()=>{const g=await import('/src/karaoke/guidePitchRun.ts');const s=g.useKaraokeGuideStore.getState();if(!s.guide)return null;return {midi:Array.from(s.guide.midi),clarity:Array.from(s.guide.clarity),energy:s.guide.energy?Array.from(s.guide.energy):undefined}})()" > guide.json
```
- `test/fixtures/usdx-demo/` 是冒烟样例，验证整条脚本链路。

真实曲库实测已跑通：下载了 3 首 CC 歌曲（Code Monkey / I Feel Fantastic / Shearer 69），用 `dev/stemSplit` 的 GPU f16 引擎（确认 RTX 5060 Ti，34× 实时）分四轨，再用 `test/manual/export_guide_from_stems.ts` 导出 guide.json。结果：

| 歌曲 | coverage | false/min | octaveErr | voicingFA | RPA@50 |
| --- | --- | --- | --- | --- | --- |
| Code Monkey | 0.18 | 1.0 | 0.00 | 0.14 | 0.64 |
| I Feel Fantastic | 0.10 | 0.3 | 0.71 | 0.15 | 0.55 |
| Shearer 69 | 0.10 | 0.0 | 0.00 | 0.06 | 0.76 |
| 平均 | 0.13 | 0.4 | 0.24 | 0.11 | 0.65 |

这些是基线数据，不是宣称已达到高质量。I Feel Fantastic 的 octaveErr 很高（参考中位音 71、生成中位音 59），说明源音频与谱面可能差一个八度，正好说明离线指标有必要。`dev/stemSplit/main.cjs` 也补上了主程序的 GPU 偏好设置，避免独立原型误用核显。

## 7. 仍存在的差距

1. **帧级 Viterbi 仍是半音格状态机**，不是 pYIN 那种连续概率模型；观测代价来自 clarity 与半音距离，没有网络 softmax 后验。
2. **伴奏三轨 SNR 门限已撤回**：它让 guide 任务多等三路 reader，分析时间明显变长；当前回到单 reader 的人声 RMS 门限。
3. **离线指标已有合成 fixture 批量脚本**，真实曲库跑分还缺 USDX parser 或标注集导入。
4. **单行署名现在也会跳过**，但极少数把信息写成正文样式的情况仍依赖 `detectLeadingStaffBlock` 的识别质量。

## 8. 结论

用户总结的三条规则方向是对的，但它们覆盖了完整体系的中后段；前面还缺“信号可信层”，后面还缺“评估层”。系统化后的优先级应是：

1. 缓存逐帧人声 RMS，保持单 reader 的快速分析；
2. 用 Viterbi / 最大转移率替代部分启发式连续性修复；
3. 建立离线指标集和合成 fixtures 批量门禁；
4. 接 UltraStar 歌库或 MIR-1K 做真实曲库跑分；
5. 继续保留歌词闸门、局部中位数、短簇删除和局部补缺这些已验证有效的启发式。
