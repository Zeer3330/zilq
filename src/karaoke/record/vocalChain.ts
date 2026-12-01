// src/karaoke/record/vocalChain.ts
// 人声美化链的单一真源：耳返（monitorEngine）与成品（prepareStems）读同一组参数，A/B 才一致。
// 链顺序照 OBS 麦克风滤镜：修音色（EQ）→ 去齿音 → 收动态（压缩）→ 激励 → 限幅。
// 参数集中的常量对象在这里；节点构建在 monitorEngine，离线渲染在本文件的 renderVocalChain。

/** 三段音色：低架 160 Hz / 中峰 1 kHz / 高架 6 kHz 的增益（dB）。preset 存基线，界面存偏移。 */
export type ToneTriple = { low: number; mid: number; high: number };

export const NEUTRAL_TONE: ToneTriple = { low: 0, mid: 0, high: 0 };

export type VocalChainParams = {
    highpassHz: number;
    mud: { frequencyHz: number; q: number; gainDb: number };
    presence: { frequencyHz: number; q: number; gainDb: number };
    compressor: { thresholdDb: number; kneeDb: number; ratio: number; attackSec: number; releaseSec: number };
    limiter: { thresholdDb: number; kneeDb: number; ratio: number; attackSec: number; releaseSec: number };
    /** 分带 de-esser：高频带单独压缩再合回（Web Audio 无侧链的近似）。 */
    deesser: { splitHz: number; thresholdDb: number; kneeDb: number; ratio: number; attackSec: number; releaseSec: number };
    /** 并联激励器：高通 → tanh 曲线 → 增益混回。 */
    exciter: { splitHz: number; mix: number; curvePoints: number; drive: number };
};

/**
 * 默认值照搬原 monitorEngine 的五组节点（高通 80 / 260 Hz −3 / 3.2 kHz +2.5 /
 * 压缩 −18 3:1 / 限幅 −1.5 20:1），听感不变；新增 de-esser 与激励器参数取保守值。
 */
export const VOCAL_CHAIN_PARAMS: VocalChainParams = {
    highpassHz: 80,
    mud: { frequencyHz: 260, q: 1, gainDb: -3 },
    presence: { frequencyHz: 3200, q: 0.9, gainDb: 2.5 },
    compressor: { thresholdDb: -18, kneeDb: 6, ratio: 3, attackSec: 0.01, releaseSec: 0.12 },
    limiter: { thresholdDb: -1.5, kneeDb: 0, ratio: 20, attackSec: 0.002, releaseSec: 0.08 },
    deesser: { splitHz: 5500, thresholdDb: -24, kneeDb: 6, ratio: 4, attackSec: 0.001, releaseSec: 0.06 },
    exciter: { splitHz: 4000, mix: 0.12, curvePoints: 1024, drive: 2 },
};

/** tanh 激励曲线；预生成成 Float32Array，音频线程/离线渲染都不在循环里算函数。 */
export const makeExciterCurve = (points: number, drive: number): Float32Array<ArrayBuffer> => {
    const count = Math.max(2, Math.round(points));
    const curve = new Float32Array(count);
    for (let i = 0; i < count; i += 1) {
        const x = (i / (count - 1)) * 2 - 1;
        curve[i] = Math.tanh(x * drive) / Math.tanh(drive);
    }
    return curve;
};

const configureCompressor = (node: DynamicsCompressorNode, params: VocalChainParams['compressor']): void => {
    node.threshold.value = params.thresholdDb;
    node.knee.value = params.kneeDb;
    node.ratio.value = params.ratio;
    node.attack.value = params.attackSec;
    node.release.value = params.releaseSec;
};

/**
 * 把一条单声道人声过与耳返同参数的链，返回等长 AudioBuffer。任何一步失败都由调用方兜底用原始人声。
 * 离线 chains 里的 de-esser 走「低通原样 + 高通压缩后合回」的分带近似；激励器走并联高通 + 曲线。
 */
export const renderVocalChain = async (
    vocal: AudioBuffer,
    params: VocalChainParams = VOCAL_CHAIN_PARAMS,
    /** 完成页的音色/均衡偏移：叠在 preset 基线之上 */
    tone: ToneTriple = NEUTRAL_TONE,
): Promise<AudioBuffer> => {
    const context = new OfflineAudioContext(
        vocal.numberOfChannels,
        vocal.length,
        vocal.sampleRate,
    );
    const source = context.createBufferSource();
    source.buffer = vocal;

    const highpass = context.createBiquadFilter();
    highpass.type = 'highpass';
    highpass.frequency.value = params.highpassHz;
    // 三段音色：先低架、再中峰、最后高架，位置在高通之后、去浑浊之前。
    const lowShelf = context.createBiquadFilter();
    lowShelf.type = 'lowshelf';
    lowShelf.frequency.value = 160;
    lowShelf.gain.value = tone.low;
    highpass.connect(lowShelf);
    const midPeak = context.createBiquadFilter();
    midPeak.type = 'peaking';
    midPeak.frequency.value = 1000;
    midPeak.Q.value = 0.9;
    midPeak.gain.value = tone.mid;
    lowShelf.connect(midPeak);
    const highShelf = context.createBiquadFilter();
    highShelf.type = 'highshelf';
    highShelf.frequency.value = 6000;
    highShelf.gain.value = tone.high;
    midPeak.connect(highShelf);
    const mud = context.createBiquadFilter();
    mud.type = 'peaking';
    mud.frequency.value = params.mud.frequencyHz;
    mud.Q.value = params.mud.q;
    mud.gain.value = params.mud.gainDb;
    const presence = context.createBiquadFilter();
    presence.type = 'peaking';
    presence.frequency.value = params.presence.frequencyHz;
    presence.Q.value = params.presence.q;
    presence.gain.value = params.presence.gainDb;

    const compressor = context.createDynamicsCompressor();
    configureCompressor(compressor, params.compressor);

    // de-esser 分带：低频原样，高频过一个快压缩，再合回。
    const deLow = context.createBiquadFilter();
    deLow.type = 'lowpass';
    deLow.frequency.value = params.deesser.splitHz;
    const deHigh = context.createBiquadFilter();
    deHigh.type = 'highpass';
    deHigh.frequency.value = params.deesser.splitHz;
    const deComp = context.createDynamicsCompressor();
    configureCompressor(deComp, params.deesser);

    // 激励器并联支路：高通 → tanh → 增益。
    const exciterHigh = context.createBiquadFilter();
    exciterHigh.type = 'highpass';
    exciterHigh.frequency.value = params.exciter.splitHz;
    const shaper = context.createWaveShaper();
    shaper.curve = makeExciterCurve(params.exciter.curvePoints, params.exciter.drive);
    shaper.oversample = '2x';
    const exciterGain = context.createGain();
    exciterGain.gain.value = params.exciter.mix;

    const limiter = context.createDynamicsCompressor();
    configureCompressor(limiter, params.limiter);

    source.connect(highpass);
    highShelf.connect(mud);
    mud.connect(presence);
    presence.connect(deLow).connect(compressor);
    presence.connect(deHigh).connect(deComp).connect(compressor);
    compressor.connect(limiter);
    compressor.connect(exciterHigh).connect(shaper).connect(exciterGain).connect(limiter);
    limiter.connect(context.destination);

    source.start();
    return context.startRendering();
};
