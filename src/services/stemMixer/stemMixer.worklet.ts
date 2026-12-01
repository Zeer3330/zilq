// src/services/stemMixer/stemMixer.worklet.ts
// 分轨调音台的发声端：一个 AudioWorklet，插在 deck 的 MediaElementSource 与 replayGain 之间
// （stemMixerPlayer.ts）。它的输入就是元素的声音：
//   - 四个强度都是 1.0×、或播放头这里还没有分轨、或没在跟着播放时，原样透传输入——听到的就是原曲本身；
//   - 否则放自己按强度混出来的声音，和输入之间 5 ms 交叉。
// 所以分离慢了、失败了、跳到还没分的地方，听到的都是原曲，不断音；默认强度下也不改音质。
//
// 混音用的是播放头附近的一段「块」：每块是一段 [from, to) 的原曲与鼓、贝斯、人声三轨（44.1 kHz 双声道
// Int16，按 ±2 满幅存），由主线程分好、分配好再转交过来；这里不做大块分配。其他 = 原曲 − 三轨，四轨各乘
// 强度相加。主线程按播放头告诉这里留哪一段（`keep`），之外的块丢掉。
//
// 位置由主线程给（`play`：某个 AudioContext 时刻在第几个采样），这里按 44.1k → 设备采样率的比例自己走，
// 三次 Hermite 插值；采样率正好 44.1k 时走整数位置，不插值。正在放自己的声音时来了新位置（对齐）：新位置
// 有块就从旧位置直接交叉过去，不漏出原曲；没有块（跳到了还没分的地方）就先交叉回输入、换位置。强度高于 1.0× 时过一道和 automix
// 分轨交接同样的软限幅。
//
// 第二路输出是给 K 歌录制用的旁路：同样的混音，但人声轨按 0 算 —— 开着「原唱」时唱的人能听见引导人声，
// 录进成品的伴奏里却没有它，作品里只剩自己的声音。没接第二路时它照常被算出来，只是没人读。
//
// 不 import 任何东西：这个文件单独打包给 audioWorklet.addModule。

declare const sampleRate: number;
declare const currentTime: number;
declare const currentFrame: number;
declare function registerProcessor(name: string, ctor: unknown): void;
declare class AudioWorkletProcessor {
    readonly port: MessagePort;
}

export {};

const STEM_RATE = 44100;
/** 原曲与分轨都按 ±2 满幅存：有损解码的原曲常有略超满幅的过冲，不削。 */
const SCALE = 2 / 32767;
/** 输入与自己的声音之间的交叉。 */
const BLEND_SEC = 0.005;
/** 强度变化的平滑时间常数。 */
const GAIN_TAU_SEC = 0.015;
/** 多久向主线程报一次位置。 */
const REPORT_SEC = 0.25;
const LIMIT_KNEE = 0.95;
/** 一块的声道：原曲 L/R、鼓 L/R、贝斯 L/R、人声 L/R。 */
const CHANNELS = 8;
/** 移调的粒窗长度（设备采样）：50 ms；抽头相距半窗。 */
const SHIFT_WINDOW = Math.max(16, Math.round(0.05 * sampleRate));
const GRAIN_HALF = Math.round(SHIFT_WINDOW / 2);
/** 环形缓冲：容纳最大读延迟（基准 + 一窗），取 2 的幂便于回绕。 */
const SHIFT_RING = 8192;
/** 基准读延迟：读位置始终落在 [BASE, BASE+WINDOW) 的历史区间，不会读到还没写的样本。 */
const SHIFT_BASE = 2 * GRAIN_HALF;

/**
 * 中置抵消（K 歌的 B 档，`mode: center-cancel`）：没人声轨可放时，从左右声道里减掉「中置 + 人声频带」
 * 那一段，得到能唱的伴奏。人声几乎都在正中，这是最省的一招——0 ms、0 显存、不碰模型。
 *
 * 只减 170 Hz–7.6 kHz：整个中置都减会把底鼓和贝斯一起掏空。深度 0.86 而不是 1.0，留一点原唱当
 * 跟唱参考，也避免把同时在中置的军鼓、弦乐削得太干净。
 */
const CENTER_HP_HZ = 170;
const CENTER_LP_HZ = 7600;
const CENTER_DEPTH = 0.86;
/** 开关这个模式时的平滑时间常数（不是每个采样都改深度）。 */
const CENTER_TAU_SEC = 0.02;

interface Biquad { b0: number; b1: number; b2: number; a1: number; a2: number }

/** RBJ cookbook 的二阶系数，Q = 1/√2（巴特沃斯）；`high` 为真时是高通。 */
const biquad = (fc: number, fs: number, high: boolean): Biquad => {
    const w0 = (2 * Math.PI * fc) / fs;
    const cos = Math.cos(w0);
    const alpha = Math.sin(w0) / (2 * Math.SQRT1_2);
    const a0 = 1 + alpha;
    if (high) {
        const b = (1 + cos) / 2;
        return { b0: b / a0, b1: (-(1 + cos)) / a0, b2: b / a0, a1: (-2 * cos) / a0, a2: (1 - alpha) / a0 };
    }
    const b = (1 - cos) / 2;
    return { b0: b / a0, b1: (1 - cos) / a0, b2: b / a0, a1: (-2 * cos) / a0, a2: (1 - alpha) / a0 };
};

/** 与 automix/crossfadeGraph.ts 的 softLimit 同一条曲线：0.95 以下原样，以上 tanh 收住。 */
const softLimit = (x: number): number => {
    const level = x < 0 ? -x : x;
    if (level <= LIMIT_KNEE) return x;
    const room = 1 - LIMIT_KNEE;
    const held = LIMIT_KNEE + room * Math.tanh((level - LIMIT_KNEE) / room);
    return x < 0 ? -held : held;
};

interface Chunk { from: number; to: number; data: Int16Array[]; gen: number }

type Message =
    /** 一首新歌（或不再放）：之前的块在交叉回输入之后丢掉。 */
    | { type: 'load'; gen: number }
    | { type: 'chunk'; gen: number; from: number; to: number; data: Int16Array[] }
    /** 只留与 [from, to) 有交集的块。 */
    | { type: 'keep'; from: number; to: number }
    | { type: 'gains'; gains: number[] }
    /** `seq` 随位置报回去：主线程据此丢掉这次起播之前发出、晚到的位置。 */
    | { type: 'play'; position: number; at: number; speed: number; seq: number }
    /** 没人声轨时对输入做中置抵消（K 歌 B 档）；关掉就原样透传。 */
    | { type: 'mode'; centerCancel: boolean }
    /** K 歌升降调：半音数，0 为原调。worklet 内双抽头粒状移调，速度不变。 */
    | { type: 'key'; semitones: number }
    /** K 歌录制：把第二路伴奏 PCM 直接回传主线程，不再绕 MediaStreamDestination。 */
    | { type: 'capture'; on: boolean }
    | { type: 'stop' };

class StemMixerProcessor extends AudioWorkletProcessor {
    private chunks: Chunk[] = [];
    /** 主线程最新的一代（一首歌一代）。 */
    private gen = 0;
    /** 正在放的那一代：换歌后交叉回输入的 5 ms 里还读上一首的块，回到输入了才换成最新的。 */
    private playGen = 0;
    /** 上一次找到的块，下一个采样多半还在它里面。 */
    private last: Chunk | null = null;
    /** 目标强度，顺序同模型：鼓、贝斯、其他、人声。 */
    private target = [1, 1, 1, 1];
    private gains = [1, 1, 1, 1];
    private readonly from = [1, 1, 1, 1];
    private position = 0;
    private speed = STEM_RATE / sampleRate;
    private playing = false;
    private pending: { position: number; speed: number; seq: number; at: number } | null = null;
    private seq = 0;
    /** 0 透传输入 → 1 自己的声音。 */
    private blend = 0;
    private sinceReport = 0;
    private readonly values = new Float64Array(CHANNELS);
    /** 放着自己的声音时重新给了位置（对齐）：从旧位置交叉到新位置，旧位置在这里接着走。 */
    private jumpFrom: number | null = null;
    private jumpMix = 0;
    private ownL = 0;
    private ownR = 0;
    /** 第二路输出（录制旁路）的同一位置：不带人声轨。 */
    private dryL = 0;
    private dryR = 0;
    /** K 歌录制：第二路 PCM 按绝对设备采样位置分批回传主线程。 */
    private capturing = false;
    private captureBlock = 4096;
    private captureL = new Float32Array(4096);
    private captureR = new Float32Array(4096);
    private captureAt = 0;
    private captureStart = -1;
    /** 交叉回输入的途中来的 `keep`：正在读的块先留着，回到输入了再按它丢。 */
    private keepLater: { from: number; to: number } | null = null;
    /** 中置抵消深度：0 关，CENTER_DEPTH 开；来开关时朝目标平滑，不在一个采样上跳。 */
    private cc = 0;
    private ccTarget = 0;
    private readonly hp = biquad(CENTER_HP_HZ, sampleRate, true);
    private readonly lp = biquad(CENTER_LP_HZ, sampleRate, false);
    /** 两级 biquad 的状态（转置直接型 II）。 */
    private hz1 = 0;
    private hz2 = 0;
    private lz1 = 0;
    private lz2 = 0;
    /** 升降调：1 为原调（移调器完全旁路，bit-exact）。 */
    private pitchRatio = 1;
    /** 移调环形缓冲：post-mix 的历史样本，四条声道都存，抽头从中读。预分配，音频线程不分配。 */
    private readonly shiftL = new Float32Array(SHIFT_RING);
    private readonly shiftR = new Float32Array(SHIFT_RING);
    private readonly shiftDL = new Float32Array(SHIFT_RING);
    private readonly shiftDR = new Float32Array(SHIFT_RING);
    private shiftWrite = 0;
    /** 两颗粒的读位置（浮点，环形坐标）与 age（[0, WINDOW)）；相距半窗，age 满窗重启到另一颗之前。 */
    private shiftR1 = 0;
    private shiftR2 = 0;
    private shiftAge1 = 0;
    private shiftAge2 = 0;
    private shiftPrimed = false;

    constructor() {
        super();
        this.port.onmessage = (event: MessageEvent<Message>) => this.receive(event.data);
    }

    /** 把攒够的一批伴奏 PCM 交给主线程；转移 buffer，音频线程不再留它。 */
    private flushCapture() {
        if (this.captureAt === 0 || this.captureStart < 0) return;
        const from = this.captureStart;
        const to = from + this.captureAt;
        const left = this.captureL;
        const right = this.captureR;
        this.port.postMessage(
            { type: 'captured', from, to, left, right },
            [left.buffer, right.buffer],
        );
        this.captureL = new Float32Array(this.captureBlock);
        this.captureR = new Float32Array(this.captureBlock);
        this.captureAt = 0;
        this.captureStart = to;
    }

    private receive(message: Message) {
        switch (message.type) {
            case 'load':
                this.gen = message.gen;
                this.jumpFrom = null;
                this.playing = false;
                this.pending = null;
                break;
            case 'chunk':
                if (message.gen !== this.gen) return;
                this.chunks.push({ from: message.from, to: message.to, data: message.data, gen: message.gen });
                this.chunks.sort((a, b) => a.from - b.from);
                break;
            case 'keep':
                this.keep(message.from, message.to);
                break;
            case 'gains':
                this.target = message.gains.slice(0, 4);
                break;
            case 'play':
                this.pending = { position: message.position, speed: message.speed, seq: message.seq, at: message.at };
                break;
            case 'mode':
                this.ccTarget = message.centerCancel ? CENTER_DEPTH : 0;
                // 关掉时把滤波器状态清干净：下一次开不会接着上次的尾巴（那会是一声噗）。
                if (!message.centerCancel) {
                    this.hz1 = 0; this.hz2 = 0; this.lz1 = 0; this.lz2 = 0;
                }
                break;
            case 'key':
                this.pitchRatio = Math.pow(2, Math.max(-5, Math.min(5, message.semitones)) / 12);
                break;
            case 'capture':
                this.flushCapture();
                this.capturing = message.on;
                this.captureStart = -1;
                break;
            case 'stop':
                this.pending = null;
                this.playing = false;
                this.jumpFrom = null;
                break;
            default:
        }
    }

    /**
     * 只留与 [from, to) 有交集的块。还没交叉回输入时（跳转了，正淡出旧位置）旧位置附近的块先留着，
     * 否则淡出的那几毫秒读到的是 0。
     */
    private keep(from: number, to: number) {
        const span = 2 * BLEND_SEC * sampleRate * this.speed;
        const near = this.blend > 0
            ? [this.position, this.jumpFrom ?? this.position].map(at => [Math.floor(at) - 2, Math.ceil(at + span) + 2])
            : null;
        this.chunks = this.chunks.filter(chunk => (chunk.to > from && chunk.from < to)
            || (near !== null && near.some(([a, b]) => chunk.to > a && chunk.from < b)));
        this.keepLater = near ? { from, to } : null;
        this.last = null;
    }

    /** 含第 `at` 个采样的块（正在放的这一代的）。 */
    private chunkAt(at: number): Chunk | null {
        const last = this.last;
        if (last && last.gen === this.playGen && at >= last.from && at < last.to) return last;
        for (const chunk of this.chunks) {
            if (chunk.gen === this.playGen && at >= chunk.from && at < chunk.to) {
                this.last = chunk;
                return chunk;
            }
        }
        return null;
    }

    /** [from, to] 是否整段都有块（块之间首尾相接，逐块走过去）。 */
    private covered(from: number, to: number): boolean {
        let at = Math.max(0, from);
        while (at <= to) {
            const chunk = this.chunkAt(at);
            if (!chunk) return false;
            at = chunk.to;
        }
        return true;
    }

    /** 中置那一份里 170 Hz–7.6 kHz 的部分：两级 biquad 串起来，返回带内信号。 */
    private bandMid(x: number): number {
        const hp = this.hp;
        const high = hp.b0 * x + this.hz1;
        this.hz1 = hp.b1 * x - hp.a1 * high + this.hz2;
        this.hz2 = hp.b2 * x - hp.a2 * high;
        const lp = this.lp;
        const low = lp.b0 * high + this.lz1;
        this.lz1 = lp.b1 * high - lp.a1 * low + this.lz2;
        this.lz2 = lp.b2 * high - lp.a2 * low;
        return low;
    }

    private sample(k: number, at: number): number {
        const chunk = this.chunkAt(at);
        return chunk ? chunk.data[k][at - chunk.from] : 0;
    }

    /** 八个声道在 `position` 处的值（未缩放）写进 `values`。 */
    private read(position: number) {
        const values = this.values;
        const i = Math.floor(position);
        const t = position - i;
        const chunk = this.chunkAt(i);
        if (t === 0) {
            for (let k = 0; k < CHANNELS; k += 1) values[k] = chunk ? chunk.data[k][i - chunk.from] : 0;
            return;
        }
        // 四个点都在同一块里时直接读，跨块时逐点找。
        const inside = chunk !== null && i - 1 >= chunk.from && i + 2 < chunk.to;
        for (let k = 0; k < CHANNELS; k += 1) {
            let y0: number; let y1: number; let y2: number; let y3: number;
            if (inside) {
                const data = chunk.data[k];
                const o = i - chunk.from;
                y0 = data[o - 1]; y1 = data[o]; y2 = data[o + 1]; y3 = data[o + 2];
            } else {
                y0 = this.sample(k, i - 1); y1 = this.sample(k, i); y2 = this.sample(k, i + 1); y3 = this.sample(k, i + 2);
            }
            const c1 = 0.5 * (y2 - y0);
            const c2 = y0 - 2.5 * y1 + 2 * y2 - 0.5 * y3;
            const c3 = 0.5 * (y3 - y0) + 1.5 * (y1 - y2);
            values[k] = ((c3 * t + c2) * t + c1) * t + y1;
        }
    }

    /** 自己的声音在 `position` 处（四个强度），写进 ownL / ownR 与录制旁路的 dryL / dryR。 */
    private own(position: number, gd: number, gb: number, go: number, gv: number) {
        this.read(position);
        const v = this.values;
        // 四轨各乘强度之和，其他 = 原曲 − 三轨：原曲 × 其他的强度，加三轨各自与它之差。
        this.ownL = (go * v[0] + (gd - go) * v[2] + (gb - go) * v[4] + (gv - go) * v[6]) * SCALE;
        this.ownR = (go * v[1] + (gd - go) * v[3] + (gb - go) * v[5] + (gv - go) * v[7]) * SCALE;
        // 录制旁路：人声轨按 0 算，其余三轨照用户听到的强度。
        this.dryL = (go * v[0] + (gd - go) * v[2] + (gb - go) * v[4] - go * v[6]) * SCALE;
        this.dryR = (go * v[1] + (gd - go) * v[3] + (gb - go) * v[5] - go * v[7]) * SCALE;
    }

    /**
     * 双粒状移调：两条 post-mix 声道写进环形缓冲；两颗粒各按 pitchRatio 读、相距半窗，
     * Hann 包络等功率交叉淡化（平方和恒为 1，age=0 处权重 0，重启无台阶）。输出仍每帧一个 →
     * 速度不变、只变音高。age 满窗的颗粒重启到另一颗之前 WINDOW 处，读位置连续。
     * 原调（ratio===1）整段旁路，bit-exact；环形缓冲照常写，切到非 0 时历史已在、不静音。
     */
    private shiftSample(): void {
        const ratio = this.pitchRatio;
        const w = this.shiftWrite;
        this.shiftL[w] = this.ownL;
        this.shiftR[w] = this.ownR;
        this.shiftDL[w] = this.dryL;
        this.shiftDR[w] = this.dryR;
        this.shiftWrite = (w + 1) & (SHIFT_RING - 1);
        if (ratio === 1) {
            this.shiftPrimed = false;
            return;
        }

        if (!this.shiftPrimed) {
            // 首帧按当前写指针铺两颗粒：相距半窗、age 相距半窗。
            this.shiftR1 = (this.shiftWrite - SHIFT_BASE + SHIFT_RING) & (SHIFT_RING - 1);
            this.shiftR2 = (this.shiftR1 + GRAIN_HALF) & (SHIFT_RING - 1);
            this.shiftAge1 = 0;
            this.shiftAge2 = GRAIN_HALF;
            this.shiftPrimed = true;
        }
        this.shiftR1 += ratio;
        this.shiftR2 += ratio;
        this.shiftAge1 += ratio;
        this.shiftAge2 += ratio;
        if (this.shiftAge1 >= SHIFT_WINDOW) {
            this.shiftAge1 -= SHIFT_WINDOW;
            this.shiftR1 = this.shiftR2 - GRAIN_HALF;
        }
        if (this.shiftAge2 >= SHIFT_WINDOW) {
            this.shiftAge2 -= SHIFT_WINDOW;
            this.shiftR2 = this.shiftR1 + GRAIN_HALF;
        }
        const i1 = Math.floor(this.shiftR1) & (SHIFT_RING - 1);
        const i2 = Math.floor(this.shiftR2) & (SHIFT_RING - 1);
        const t1 = this.shiftAge1 / SHIFT_WINDOW;
        const w1 = Math.sin(Math.PI * t1);
        const w2 = Math.abs(Math.cos(Math.PI * t1));
        this.ownL = this.shiftL[i1] * w1 + this.shiftL[i2] * w2;
        this.ownR = this.shiftR[i1] * w1 + this.shiftR[i2] * w2;
        this.dryL = this.shiftDL[i1] * w1 + this.shiftDL[i2] * w2;
        this.dryR = this.shiftDR[i1] * w1 + this.shiftDR[i2] * w2;
    }

    process(inputs: Array<Array<Float32Array | undefined>>, outputs: Float32Array[][]): boolean {
        const out = outputs[0];
        const left = out[0];
        const right = out[1] ?? out[0];
        // K 歌录制旁路（第二路输出）：同样的混音，没有人声轨。节点固定开两路，这一路一定在。
        const dryOut = outputs[1];
        const dryLeft = dryOut[0];
        const dryRight = dryOut[1] ?? dryOut[0];
        const frames = left.length;
        // K 歌录制：设备采样率的绝对位置；this.position 是 44.1k 的音乐采样位置。
        const captureDeviceAt = Math.round(this.position / this.speed);
        const input = inputs[0] ?? [];
        const inL: Float32Array | undefined = input[0];
        const inR: Float32Array | undefined = input[1] ?? input[0];

        // 到点的新位置：放着输入时直接换；放着自己的声音时，新位置也有块（对齐、近处跳转）就从旧位置交叉过去，
        // 没有就先交叉回输入、回到输入了再换。没到点之前照旧放。
        const pending = this.pending !== null && this.pending.at < currentTime + frames / sampleRate ? this.pending : null;
        const due = pending !== null;
        // 这个 quantum 从 currentTime 起：`at` 在它里面时往回算，晚到了往前补。
        const raw = pending ? Math.max(0, pending.position + (currentTime - pending.at) * pending.speed * sampleRate) : 0;
        const target = pending?.speed === 1 ? Math.round(raw) : raw;
        const jumpable = pending !== null && this.blend > 0 && this.playing && this.jumpFrom === null && pending.speed === this.speed
            && this.covered(Math.floor(target) - 1, Math.ceil(target + (frames + BLEND_SEC * sampleRate) * this.speed) + 2);
        if (jumpable) {
            this.jumpFrom = this.position;
            this.jumpMix = 0;
        }
        if (pending && (this.blend === 0 || jumpable)) {
            this.position = target;
            this.speed = pending.speed;
            this.seq = pending.seq;
            this.sinceReport = 0;
            this.playing = true;
            this.pending = null;
            // 锚点：这一帧（currentFrame，音频线程的绝对帧号）对应歌曲的这个位置。
            // K 歌录音拿它把人声块换算成歌曲时间 —— 两个数在同一时刻取，比主线程读播放头准，
            // 也不受 seek 落地那几十毫秒影响（落地前的帧落在锚点之前，导出时自然被排除）。
            this.port.postMessage({ type: 'anchor', frame: currentFrame, position: target, seq: this.seq });
        }
        if (this.blend === 0 && this.keepLater) this.keep(this.keepLater.from, this.keepLater.to);
        // 上一首的块：交叉回输入以后丢掉。
        if (this.blend === 0 && this.playGen !== this.gen) {
            this.playGen = this.gen;
            this.chunks = this.chunks.filter(chunk => chunk.gen === this.gen);
            this.last = null;
        }

        // 强度：每个 quantum 朝目标走一步，quantum 内线性插。
        const k = 1 - Math.exp(-frames / (GAIN_TAU_SEC * sampleRate));
        // 音频线程上不分配：上一个 quantum 的强度抄进预先留好的数组。
        const from = this.from;
        let unity = true;
        let limit = false;
        for (let s = 0; s < 4; s += 1) {
            from[s] = this.gains[s];
            this.gains[s] += (this.target[s] - this.gains[s]) * k;
            if (Math.abs(this.target[s] - this.gains[s]) < 1e-4) this.gains[s] = this.target[s];
            if (from[s] !== 1 || this.gains[s] !== 1 || this.target[s] !== 1) unity = false;
            if (from[s] > 1 || this.gains[s] > 1) limit = true;
        }
        // 往前多看一个交叉的长度：走出有块的地方之前就已交叉回输入。
        const ahead = Math.ceil(this.position + (frames + BLEND_SEC * sampleRate) * this.speed) + 2;
        // 到点了却还没换（新位置没有块，要先交叉回输入）：这时不要自己的声音。换过了就照常。
        const want = this.playing && !(due && this.pending !== null) && this.playGen === this.gen && !unity && this.covered(Math.floor(this.position) - 1, ahead);
        const step = 1 / (BLEND_SEC * sampleRate);
        // 中置抵消的深度：每个 quantum 走一步，quantum 内当常量（20 ms 时间常数，听不出台阶）。
        const ck = 1 - Math.exp(-frames / (CENTER_TAU_SEC * sampleRate));
        this.cc += (this.ccTarget - this.cc) * ck;
        if (Math.abs(this.ccTarget - this.cc) < 1e-4) this.cc = this.ccTarget;
        const cc = this.cc;

        for (let i = 0; i < frames; i += 1) {
            this.blend = want ? Math.min(1, this.blend + step) : Math.max(0, this.blend - step);
            let xL = inL ? inL[i] : 0;
            let xR = inR ? inR[i] : 0;
            // 没有自己的声音时这里就是 B 档的伴奏；有了自己的声音，它只当交叉的那一头。
            if (cc > 0) {
                const band = this.bandMid((xL + xR) * 0.5);
                xL -= cc * band;
                xR -= cc * band;
            }
            if (this.blend === 0) {
                // 透传段（含 B 档中置抵消后的 xL/xR）也过同一个移调器：没分轨时照样能升降调。
                this.ownL = xL;
                this.ownR = xR;
                this.dryL = xL;
                this.dryR = xR;
                this.jumpFrom = null;
            } else {
                const t = i / frames;
                const gd = from[0] + (this.gains[0] - from[0]) * t;
                const gb = from[1] + (this.gains[1] - from[1]) * t;
                const go = from[2] + (this.gains[2] - from[2]) * t;
                const gv = from[3] + (this.gains[3] - from[3]) * t;
                this.own(this.position, gd, gb, go, gv);
                let l = this.ownL;
                let r = this.ownR;
                let dl = this.dryL;
                let dr = this.dryR;
                if (this.jumpFrom !== null) {
                    this.own(this.jumpFrom, gd, gb, go, gv);
                    l = this.ownL + (l - this.ownL) * this.jumpMix;
                    r = this.ownR + (r - this.ownR) * this.jumpMix;
                    dl = this.dryL + (dl - this.dryL) * this.jumpMix;
                    dr = this.dryR + (dr - this.dryR) * this.jumpMix;
                    this.jumpFrom += this.speed;
                    this.jumpMix += step;
                    if (this.jumpMix >= 1) this.jumpFrom = null;
                }
                if (limit) {
                    l = softLimit(l);
                    r = softLimit(r);
                }
                // 先混好 post-mix 的四路，再统一过移调器：透传那一头和自己的声音同步移调，
                // 交叉淡化期间音高一致，不会一半移了一半没移。
                this.ownL = xL + (l - xL) * this.blend;
                this.ownR = xR + (r - xR) * this.blend;
                this.dryL = xL + (dl - xL) * this.blend;
                this.dryR = xR + (dr - xR) * this.blend;
            }
            this.shiftSample();
            left[i] = this.ownL;
            right[i] = this.ownR;
            dryLeft[i] = this.dryL;
            dryRight[i] = this.dryR;
            // 第二路的 PCM 直接回主线程：只有正在跟着这首歌放时才算「实际录到的区间」。
            if (this.capturing && this.playing) {
                if (this.captureStart < 0) this.captureStart = captureDeviceAt + i;
                this.captureL[this.captureAt] = dryLeft[i];
                this.captureR[this.captureAt] = dryRight[i];
                this.captureAt += 1;
                if (this.captureAt >= this.captureBlock) this.flushCapture();
            }
            // 停下以后交叉回输入的那几毫秒里也照常往前走，不在一个采样上停住。
            if (this.playing || this.blend > 0) this.position += this.speed;
        }
        // 满 4096 帧才在循环里 flush；这里不逐 quantum 发半块，避免每秒上百条消息。
        for (let c = 2; c < out.length; c += 1) out[c].fill(0);
        for (let c = 2; c < dryOut.length; c += 1) dryOut[c].fill(0);
        this.sinceReport += frames / sampleRate;
        if (this.playing && this.sinceReport >= REPORT_SEC) {
            this.sinceReport = 0;
            this.port.postMessage({ type: 'position', position: this.position, time: currentTime + frames / sampleRate, seq: this.seq });
        }
        return true;
    }
}

registerProcessor('folia-stem-mixer', StemMixerProcessor);
