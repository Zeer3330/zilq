# K 歌五维权重校准与听感 A/B（人工流程）

对应审计 §2.3–2.4。AI 可以生成夹具、跑拟合、给出客观代理指标，但**主观听感必须由人完成**；本目录把人工步骤固定下来，避免「权重是初值」的状态一直挂着。

## 1. 五维权重校准

```bash
npx tsx test/manual/karaoke-score-calibration/generateFixtures.ts
```

再渲染成可听的 WAV（每段 2 秒，48 kHz）：

```bash
node test/manual/karaoke-score-calibration/renderFixtures.mjs
```

产物在 `wav/`（本地生成，已 gitignore）：`f01.wav`…`f24.wav` 与 `play-order.txt`（打乱后的试听顺序）。按 `play-order.txt` 的顺序听，听完把总分填进 `fixtures.json` 里对应 id 的 `subjectiveScore`。

`fixtures.json` 生成 24 段（8 种强弱组合 × 3 个随机种子），每段有：

- `points`：合成的 2 秒音高/能量序列（48 kHz 语义，20 ms 一帧，确定性）；
- `machine`：当前 `scoreWindow` 的五维分与总分；
- `labels`：五个维度的预期强弱，只是复核提示，不参与拟合；
- `subjectiveScore`：留空，人工填。

**标注方法（20–30 条）**：把每段 `points` 用任意工具画成音高曲线 + 能量曲线（或按同样参数用真声唱一遍录回），按「如果这是朋友唱的一句，你给多少分」打 0–100。只打总分，不打五维分——五维分已有机器值，让人工总分去约束权重，才能发现权重偏了。至少 20 条，建议 24 条全部标完；标注时不要看 `machine.score`，避免锚定。

```bash
npx tsx test/manual/karaoke-score-calibration/analyze.ts --write
```

脚本在「权重和 1、每维 ≥0.05」的约束下拟合最小二乘，并报拟合前后的 Spearman 等级相关。验收线：拟合后 Spearman ≥ 0.8 且 MSE 下降；若拟合权重与当前初值（0.45/0.25/0.10/0.10/0.10）差 ≤0.03，就把初值保留并在审计报告里注明「已验证」。不建议直接把机器拟合值写回 `src/karaoke/scoring.ts`：先看哪些 fixture 残差最大，确认是维度定义问题还是权重问题。

## 2. 听感 A/B

三项都缺人工记录，逐项做 A/B（同一段干声、同一耳机、随机顺序、盲听）：

| 项 | A / B | 关注点 | 通过线 |
| --- | --- | --- | --- |
| preset 五档可分 | studio / theater / stairwell / retro / electric 两两盲听 | 五档里至少能稳定认出 4 档；相邻档混淆可记，但 studio 与 electric 不可混 | 4/5 可辨认 |
| 修音自然度 | `correctTargetsOf` 开 / 关（强度 0.5 与 1.0 各一组） | 段尾 40 ms 回到原音高的「掉下来」是否可闻；有无金属味/颤音被抹平 | 无机器声，强度 1.0 仍可接受 |
| 移调瞬态 | ±1 / ±3 半音，原速与快速转音各一段 | 双粒状交叉处有无"咔哒"、合唱感、辅音模糊 | 无瞬态杂音，±3 半音可唱 |

素材可用 `docs/karaoke-audio/` 里已有的干声/降噪 A/B wav；修音与移调的 A/B 样本需要在应用里导出（干声导出见 `karaoke-export` 命令与结算页「干声 WAV」按钮）。复制 `blind-ab-template.md` 为 `ab-<项目>-<日期>.md`，写清样本名、顺序、判断、残差描述，不要只写「通过」。

客观代理指标（不替代人耳）：

```bash
node test/manual/karaoke-score-calibration/ab-objective.mjs
node --experimental-strip-types test/manual/karaoke-score-calibration/weight-sensitivity.mjs
```

分别产出 `docs/karaoke-ab-objective.json`（降噪 A/B 的电平/高频占比/逐样本差分）与 `docs/karaoke-weight-sensitivity.json`（权重扰动对总分和评级的影响）。现有报告的结论：降噪两版差异极小（差分相对 -46.6 dB、相关系数 0.999965），pitch 权重加 0.05 才足以让部分样本换评级——听感差异必须靠人耳确认，不能从这些数字反推。

## 3. 目前状态

- 夹具、可听 WAV、拟合与客观脚本：**已提供**（本节上方的命令）。生成 24 段并渲染成可听 WAV；用「当前总分 + 固定微小扰动」当假标注做过一次管线自检，Spearman 0.883 → 0.883、MSE 17.19 → 16.89，只证明脚本能跑通，**不是校准结论**。
- 真人标注与盲听：**未做**；本目录不会伪造主观分。审计里这两项仍是验收缺口，直到有人把 `subjectiveScore` 填进 `fixtures.json` 并跑出拟合报告。
