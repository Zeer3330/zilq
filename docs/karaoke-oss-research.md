# K 歌音准与去伴奏：GitHub 上十个项目的实现逻辑

> 2026-11-28。按 star 数取与「分离人声 / 音高检测 / 伴奏与回声处理 / K 歌打分」直接相关的项目，
> 逐个读它们的 README 与关键源码（不是照抄 Wiki 的简介），最后落到 Folia 的取舍。
> star 数取自 GitHub API（同一时点）。

---

## 1. 排名与它们各自解决的问题

| # | 项目 | ★ | 做了什么 | 与我们相关的那一块 |
| --- | --- | --- | --- | --- |
| 1 | [deezer/spleeter](https://github.com/deezer/spleeter) | 28543 | 四轨分离（人声/鼓/贝斯/其他），TensorFlow | 频谱掩码式分离的代表 |
| 2 | [Anjok07/ultimatevocalremovergui](https://github.com/Anjok07/ultimatevocalremovergui) | 27429 | UVR 桌面版，几十个分离模型 + 集成 | 「伴奏从哪来」的模型库与集成思路 |
| 3 | [facebookresearch/demucs](https://github.com/facebookresearch/demucs) | 10427 | htdemucs，混合时域/频域四轨分离 | **Folia 内置分轨就是它的 WGSL 移植** |
| 4 | [librosa/librosa](https://github.com/librosa/librosa) | 9225 | 音频分析工具箱 | `yin` / `pyin` 的参考实现 |
| 5 | [spotify/basic-pitch](https://github.com/spotify/basic-pitch) | 6138 | 复音音高 → MIDI 音符事件 | 「连续帧 → 音符」的那一步 |
| 6 | [xiph/rnnoise](https://github.com/xiph/rnnoise) | 5985 | 10 ms 帧的循环网络降噪 | 麦克风前处理（不是回声消除） |
| 7 | [Rikorose/DeepFilterNet](https://github.com/Rikorose/DeepFilterNet) | 5125 | 48 kHz 实时语音增强 | 同上，频带增益 + 深滤波 |
| 8 | [aubio/aubio](https://github.com/aubio/aubio) | 3793 | C 写的实时音高/起音检测 | `yin`/`mcomb`，很多 K 歌 App 的内核 |
| 9 | [stemrollerapp/stemroller](https://github.com/stemrollerapp/stemroller) | 3201 | Electron 壳 + 打包 demucs 命令行 | 「用 Electron 包一个分离器」的代价 |
| 10 | [tsurumeso/vocal-remover](https://github.com/tsurumeso/vocal-remover) | 1764 | demucs 改成的二轨版（人声/伴奏） | 最小可用的二轨分离 |

star 数不是相关性：真正决定「怎么打分」的三个项目 star 都不高，单独放在第 3 节。

---

## 2. 十个项目里值得抄的与不该抄的

### 2.1 分离：频谱掩码 → 混合时域（3、1、2）

- **spleeter**：STFT → U-Net 输出每个源的幅度掩码 → 乘回原相位 → iSTFT。结构简单，代价是相位借原曲，
  人声残留与「水声」都来自这里。
- **demucs / htdemucs**：一条波形分支（转置卷积直接出波形）+ 一条频谱分支，中间用跨域 Transformer 交换信息；
  训练时随机移位、重混（把不同歌的 stem 拼起来）来防止「靠时间对齐作弊」。Folia 用的就是它的四轨输出。
- **UVR**：不是一个模型，是一套模型集 + 集成（多个模型的结果加权平均），并区分两类架构：
  MDX-Net（频谱 U-Net）与 VR（幅度谱相减 + 原相位），后者天生更快、更适合「实时伴奏」这种预算。
- **vocal-remover**：把 demucs 砍成二轨并加 TTA（test-time augmentation，多版本推理再平均），
  说明「只要人声/伴奏两轨时，四轨模型是浪费」。
- **stemroller**：Electron 打包 Python + demucs CLI。**这正是 Folia 方案文档里否掉的那条路**：
  包体 + 运行时 + 首次启动都要付钱，而 demucs 的核心我们在 WebGPU 里已经跑起来了。

> 对我们的意义：伴奏的「干净」上限由模型决定，界面层做不了什么；但**引导音准不该从混音里猜**，
> 必须从分离出来的人声轨读 —— 这是我们这次改动的核心。

### 2.2 音高：帧级 F0 → 音符（4、8、5、10 之外的 crepe）

- **librosa**：`yin`（累计均值归一化差分）与 `pyin`（在 yin 上做概率化 + Viterbi 平滑）；
  `pyin` 之所以稳，是因为它**把「这一帧是哪一个八度」当成序列问题**解，而不是逐帧取最小。
- **aubio**：同一套 yin 的 C 实现，另有 `mcomb`（谐波梳状）与 `yinfft`；块处理、可实时，很多 K 歌/调音器在用。
- **basic-pitch**：CNN 输出「起音 / 音高 / 帧激活」三张图，再做音符拼接，能得到带起止时间的音符事件；
  它是复音的，我们只需要单声部人声，用不上这么大的模型。
- **crepe**（★1428）：360 维音高后验 + Viterbi 解码，是「整八度错判」问题被认真对待的起点。

**共同结论**：单帧 YIN 一定会有整八度错判；工业做法有三层 —— 抛物线插值细化周期（我们上一轮已加）、
帧级中位数过滤、**以乐句/行为单位做八度归位**。第三层我们这次补上。

### 2.3 麦克风前处理（6、7）

- **rnnoise**：10 ms 一帧，22 个 Bark 带能量 + 基音相关性作特征，循环网络输出每个带的增益。
  它是**降噪**，对「扬声器里放出来的伴奏」无能为力 —— 那是有参考信号的回声问题。
- **DeepFilterNet**：ERB 带增益 + 复数深滤波两级，48 kHz 实时，CPU 就能跑。

**共同结论**：这两个都解决不了「麦克风收到伴奏」。真正的解法是两条：
① 让浏览器/系统的回声消除（AEC）拿播放信号当参考去减；② **评分基准只认人声分轨**，
这样即使麦克风混进伴奏，也只会「唱不准」，不会「白拿分」。

---

## 3. 真正决定打分的三个项目

### 3.1 UltraStar Deluxe（★1318）：逐拍判定，音符来自谱面

`src/base/UNote.pas` 里每个 beat 做一次：取当前音符（`StartBeat <= beat < StartBeat + Duration`），
再把检测到的音**按 12 的整数倍平移到目标附近**：

```pascal
while (CurrentSound.Tone - CurrentLineFragment.Tone > 6) do CurrentSound.Tone := CurrentSound.Tone - 12;
while (CurrentSound.Tone - CurrentLineFragment.Tone < -6) do CurrentSound.Tone := CurrentSound.Tone + 12;
Range := 2 - Player[PlayerIndex].Level;         // 难度决定容差：±1..±2 个半音
if Abs(CurrentLineFragment.Tone - CurrentSound.Tone) <= Range then 记分
```

要点：

- **八度无关**：差 12 的整数倍先折回来，再比。
- **按拍给分**，整首满分归一化成 10000，长音按拍累计；金色音符、整行全中另算 line bonus。
- 说唱音符直接不看音高；自由风格音符不参与判定。
- 判定用的是「当前这一刻」的检测音，随时间轴逐拍推进，所以分数在长音里是连续涨的。

### 3.2 Nightingale（★1571）：拿人声轨当参考答案，按时间累加相似度

这是和 Folia 形态最接近的一个（Electron/Tauri + 分离 + 逐字歌词 + 打分 + 引导人声混音）。
关键实现（`client/src/features/playback/lib/pitch/state.ts`）：

1. **离线**：对分离出的 vocals 以 1024 hop 跑 pitchy（MPM）→ 每帧参考音高 + `singableTime`，
   再取全部有声帧的中位数当**八度锚点**。
2. **实时**：麦克风 2048 窗、30 Hz 检测；每次比较前把参考按**延迟补偿**（默认 80 ms，可调 0–500 ms）
   挪一下 —— 因为麦克风信号天然比播放慢。
3. **相似度**：`diff = |ref - user| mod 12`，超过 6 取 `12 - diff`，容差 6 个半音；
   EMA（0.55）平滑两条曲线再画。
4. **计分**：`Σ similarity × dt / singableTime × 1000`，拖回放头时把已经累加的贡献回滚（`rewind`）。

要点：它的分数**不是命中/未命中**，而是「对着原唱人声轨、按时间积分的贴合度」。
这天然满足「排除伴奏」：参考里本来就没有伴奏，麦克风里混进伴奏只会让相似度掉下去。

### 3.3 UltraSinger（★566）：把「人声轨 → 音符」写成流水线

用 UVR/demucs 分出人声 → Whisper 出词与时间 → 音高提取 → 把连续有声帧按半音量化、按停顿切分，
生成 UltraStar `.txt`（beat 网格上的 start/length/pitch），并反过来计算这套谱面在游戏里能得多少分。
说明「引导音符」完全可以从人声轨自动生成，不需要人工打谱，也不需要模型猜旋律。

（Performous，★649，同类开源 K 歌游戏：也是从 `.txt/.midi` 取音符、按音符窗口判定，
差异主要在渲染与多人模式，不再展开。）

---

## 4. 落到 Folia 的取舍

| 结论 | 来源 | 本轮的改动 |
| --- | --- | --- |
| 引导音准只能来自人声分轨，读不到就不出音符 | Nightingale / UltraSinger | `buildPitchEnvelope` 在没人声分轨时返回空带；删掉按字序号编出来的小调音阶 |
| 帧级八度错判要按乐句归位 | crepe / USDX | `guideForLine` 以行内已唱字中位数为锚做八度归位，再走三字中位平滑 |
| 评分与八度无关 | USDX（±12 折回）、Nightingale（mod 12） | `scoring.foldSemitones`，音准分与音准轨的「命中」判定都折八度 |
| 麦克风比播放慢，要按延迟对回时间轴 | Nightingale（默认 80 ms） | 采样时间戳减 `delayMs`（耳返抽屉里的延迟校准同时作用于评分与混音） |
| 麦克风里的伴奏要少收一点 | WebRTC AEC（rnnoise/DeepFilterNet 都不管这个） | `getUserMedia` 开 `echoCancellation`，保留原始电平（NS/AGC 仍关） |
| 成品里不该有原唱 | UltraStar/夜莺的「引导人声」滑块都只是监听 | worklet 第二路输出按人声 0 混音，录制只录这一路；完成时同时把原唱关掉 |
| 分离用现成模型，不引 Python | stemroller 的反面 | 维持 htdemucs on WebGPU，不加子进程 |

不做的事：

- 不引 crepe/basic-pitch 这类模型：单声部、25 fps 的 YIN + 归位，对 ±1 个半音的判定够了。
- 不自己做 AEC：自研自适应滤波要和播放时钟严格对齐，收益不如浏览器 AEC + 「参考只认人声轨」这一条硬约束。
- 不用 rnnoise/DeepFilterNet 当降噪：它们会把气声、弱唱一起抹掉，K 歌要的正是这些。
