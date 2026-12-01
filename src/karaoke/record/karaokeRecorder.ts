import { getStemMixerPlayer } from '../../services/stemMixer/stemMixerPlayer';
import { backingGapsOf } from '../../services/stemMixer/mixBacking';
import { estimateAlignment, type AlignLine, type AlignResult, type LineOffset } from './autoAlign';
import { correctVocal, type CorrectTarget } from './pitchCorrect';
import { denoiseVocalMode, type VocalDenoiseMode } from './vocalDenoise';
import { renderVocalChain, type ToneTriple } from './vocalChain';
import { presetOf } from '../presets';
import type { VocalPresetId } from '../presets/presetTypes';
import { FrameVocalCapture } from './vocalCapture';
import { buildVocalTrack } from './vocalTimeline';
import { clipRangeOf } from './clipRange';
import { renderMix, type MixParams, type MixStems } from './mixStems';

// src/karaoke/record/karaokeRecorder.ts
// K 歌双路录音：麦克风人声 + 分轨调音台输出的伴奏（worklet 第二路输出，人声轨按 0 算：
// 唱的时候开着「原唱」能听见引导人声，录进成品的伴奏里不会带上它）。
// 两路都用 MediaRecorder 按「段」录成 webm/opus，每段带绝对起止时间；跳转时停掉当前段并从新位置续录。
// 结算时解码所有段，按绝对样本位置写进一条与原曲等长的缓冲 —— 跳过的区间自然没有人声，只有伴奏。

/** 拿不到播放端 context 时的兜底率；正常都用 player.audioContext().sampleRate，与 capturedPcm 同率。 */
const FALLBACK_RATE = 48000;
const MIME = ['audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus'].find(
    type => typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(type),
);

type Span = {
    start: number;
    end: number;
    blobs: Promise<{ mic: Blob | null; backing: Blob | null }>;
};

type RecorderPair = {
    recorder: MediaRecorder;
    chunks: Blob[];
    done: Promise<Blob>;
};

const makeRecorder = (stream: MediaStream | null): Promise<RecorderPair> | null => {
    if (!stream || !MIME) return null;
    const chunks: Blob[] = [];
    const recorder = new MediaRecorder(stream, { mimeType: MIME });
    let resolve!: (blob: Blob) => void;
    const done = new Promise<Blob>((r) => { resolve = r; });
    recorder.ondataavailable = (event) => { if (event.data.size > 0) chunks.push(event.data); };
    recorder.onstop = () => resolve(new Blob(chunks, { type: MIME }));
    recorder.start(1000);
    return Promise.resolve({ recorder, chunks, done });
};

/** 舞台挂载时调音台 player 还在异步创建；等它出现后立刻开 worklet PCM 抓取。 */
const waitForPlayer = async (timeoutMs = 2000) => {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
        const player = getStemMixerPlayer();
        if (player) return player;
        await new Promise(resolve => setTimeout(resolve, 50));
    }
    console.warn('[Karaoke] stem mixer player was not ready; recording microphone only');
    return null;
};

/** 判断一条 buffer 是不是真有信号；Worklet 回传链路存在但全 0 时不能拿它顶掉录到的伴奏。 */
const peakOf = (buffer: AudioBuffer | null): number => {
    if (!buffer) return 0;
    let peak = 0;
    for (let channel = 0; channel < Math.min(2, buffer.numberOfChannels); channel += 1) {
        const data = buffer.getChannelData(channel);
        for (let i = 0; i < data.length; i += 1) peak = Math.max(peak, Math.abs(data[i]));
    }
    return peak;
};

const stopRecorder = (pair: Promise<RecorderPair> | null): Promise<Blob | null> => {
    if (!pair) return Promise.resolve(null);
    return pair.then(({ recorder, done }) => {
        if (recorder.state !== 'inactive') recorder.stop();
        return done;
    }).catch(() => null);
};

/**
 * 把一条 AudioBuffer 重采样到目标率。浏览器解码器/offline webm 通常是 48k，与播放端率不同时
 * 交给 OfflineAudioContext 内置重采样（带抗混叠），不再用最近邻循环——同率时直接返回原 buffer（bit-exact）。
 */
const resampleTo = async (source: AudioBuffer, targetRate: number): Promise<AudioBuffer> => {
    if (source.sampleRate === targetRate) return source;
    const frames = Math.max(1, Math.round(source.duration * targetRate));
    const context = new OfflineAudioContext(source.numberOfChannels, frames, targetRate);
    const node = context.createBufferSource();
    node.buffer = source;
    node.connect(context.destination);
    node.start();
    return context.startRendering();
};

/** 一条伴奏 PCM 的 RMS（两声道合起来），给声伴比初值用。 */
const rmsOfBuffer = (buffer: AudioBuffer | null): number => {
    if (!buffer) return 0;
    let sum = 0;
    let count = 0;
    for (let channel = 0; channel < Math.min(2, buffer.numberOfChannels); channel += 1) {
        const data = buffer.getChannelData(channel);
        for (let i = 0; i < data.length; i += 1) {
            const level = data[i] * data[i];
            if (level < 1e-8) continue;
            sum += level;
            count += 1;
        }
    }
    return count > 0 ? Math.sqrt(sum / count) : 0;
};

/** AudioBuffer → 16-bit PCM WAV，直接给 <audio> 播放和落盘。 */
export const audioBufferToWav = (buffer: AudioBuffer): Blob => {
    const channels = buffer.numberOfChannels;
    const frames = buffer.length;
    const bytes = 44 + frames * channels * 2;
    const view = new DataView(new ArrayBuffer(bytes));
    const writeText = (offset: number, text: string) => {
        for (let i = 0; i < text.length; i += 1) view.setUint8(offset + i, text.charCodeAt(i));
    };
    writeText(0, 'RIFF');
    view.setUint32(4, bytes - 8, true);
    writeText(8, 'WAVE');
    writeText(12, 'fmt ');
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, channels, true);
    view.setUint32(24, buffer.sampleRate, true);
    view.setUint32(28, buffer.sampleRate * channels * 2, true);
    view.setUint16(32, channels * 2, true);
    view.setUint16(34, 16, true);
    writeText(36, 'data');
    view.setUint32(40, frames * channels * 2, true);

    const data = Array.from({ length: channels }, (_, i) => buffer.getChannelData(i));
    let offset = 44;
    for (let frame = 0; frame < frames; frame += 1) {
        for (let channel = 0; channel < channels; channel += 1) {
            const sample = Math.max(-1, Math.min(1, data[channel][frame]));
            view.setInt16(offset, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true);
            offset += 2;
        }
    }
    return new Blob([view.buffer], { type: 'audio/wav' });
};

export class KaraokeRecorder {
    private micStream: MediaStream | null = null;
    private backingStream: MediaStream | null = null;
    private pair: Promise<RecorderPair> | null = null;
    private backPair: Promise<RecorderPair> | null = null;
    private spans: Span[] = [];
    private spanStart = 0;
    private position: () => number = () => 0;
    private started = false;
    /** 预览选句期间为 true：段已收尾，播放头在暂停处，resume 才开新段。 */
    private paused = false;
    private echoCancellation = true;
    /** 按帧号录人声的那条链；起不来时为 null，走 webm 分段兜底。 */
    private frameCapture: FrameVocalCapture | null = null;
    /** 这条 take 绑定的播放端：导出时要它的锚点，换 deck 之后也不能拿别人的。 */
    private player: ReturnType<typeof getStemMixerPlayer> = null;

    micStreamForAnalysis(): MediaStream | null { return this.micStream; }

    /** 当前歌曲播放位置（秒）。校准期间暂停演唱录音后按这个位置续录，避免 click 进成品又不丢段。 */
    positionNow(): number { return this.position(); }

    /** track 实际生效的 AEC；驱动不认约束时会和请求值不同，以这里为准。 */
    micEchoCancellation(): boolean {
        const track = this.micStream?.getAudioTracks()[0];
        const effective = track?.getSettings().echoCancellation;
        return typeof effective === 'boolean' ? effective : this.echoCancellation;
    }

    /**
     * 麦克风采集端的报告延迟：声音进到 MediaRecorder 之前的缓冲。这是录音与评分唯一该补的量，
     * 不含输出那一侧（那是耳返往返，只影响耳朵听到自己有多晚）。驱动不报就是 0。
     */
    micCaptureLatencyMs(): number {
        const track = this.micStream?.getAudioTracks()[0];
        const settings = track?.getSettings() as { latency?: number } | undefined;
        const latency = settings?.latency;
        return typeof latency === 'number' && Number.isFinite(latency) ? Math.round(latency * 1000) : 0;
    }

    /**
     * 输入处理策略只能在 getUserMedia 时定死（运行时 applyConstraints 静默无效）。
     * 换策略就重建 track，再按当前播放头断段续录，已唱的部分不丢。
     */
    async swapMicStream(echoCancellation: boolean, deviceId = ''): Promise<boolean> {
        if (!this.started) {
            this.echoCancellation = echoCancellation;
            return false;
        }
        const audio: MediaTrackConstraints = {
            echoCancellation,
            noiseSuppression: false,
            autoGainControl: false,
            ...(deviceId ? { deviceId: { exact: deviceId } } : {}),
        };
        let next: MediaStream;
        try {
            next = await navigator.mediaDevices.getUserMedia({ audio });
        } catch (error) {
            console.warn('[Karaoke] could not rebuild microphone for the new input processing', error);
            return false;
        }
        const previous = this.micStream;
        this.micStream = next;
        this.echoCancellation = echoCancellation;
        this.frameCapture?.setMic(next);
        this.rotate(this.position(), 'mic-swap');
        previous?.getTracks().forEach(track => track.stop());
        return true;
    }

    /** 请求麦克风；失败就只录伴奏（C 档纯跟唱）。 */
    async start(position: () => number, echoCancellation = true, deviceId = ''): Promise<boolean> {
        this.position = position;
        this.echoCancellation = echoCancellation;
        // 调用方（KaraokeStage）是先让播放头走、再来这里等麦克风的：记下进函数时的播放头，
        // 和真正开录那一刻的差就是要补的量。段起点必须取后者，写死 0 会让整首歌的人声一起后移。
        const requestedAt = Math.max(0, this.position());
        // 噪声抑制/自动增益仍然关掉：实测会压掉弱音、抹平动态，音准要的是原始电平。
        // AEC 由调用方按输出设备决定：耳机时关掉免得吞字，外放时开挡住伴奏。
        const audio: MediaTrackConstraints = {
            echoCancellation,
            noiseSuppression: false,
            autoGainControl: false,
            ...(deviceId ? { deviceId: { exact: deviceId } } : {}),
        };
        try {
            this.micStream = await navigator.mediaDevices.getUserMedia({ audio });
        } catch (error) {
            // 有些驱动不认这组约束：退回默认，至少还能唱（面板会照常显示音准，只是可能混进伴奏）。
            console.warn('[Karaoke] microphone with requested processing failed; falling back to defaults', error);
            try {
                this.micStream = await navigator.mediaDevices.getUserMedia({ audio: true });
            } catch (fallbackError) {
                console.warn('[Karaoke] microphone unavailable; recording backing only', fallbackError);
                this.micStream = null;
            }
        }
        // 伴奏不依赖 tapStream：直接让 worklet 把第二路 PCM 回传主线程。
        const player = await waitForPlayer();
        player?.setMixCapture(true);
        this.backingStream = player?.tapStream() ?? null;
        this.player = player;
        this.started = true;
        // 优先按帧号录人声：挂在**播放伴奏的那个** AudioContext 上，PCM 直接落，不经编码器。
        // 起不来（没有分轨、worklet 加载不了）就退回下面 openSpan 里的 webm 分段。
        if (player && this.micStream) {
            const capture = await FrameVocalCapture.attach(player.audioContext(), this.micStream);
            if (capture) {
                this.frameCapture = capture;
                capture.setEnabled(true);
            }
        }
        // 麦克风真正开始收声的这一刻才是段起点。之前写死 0，等于把「等 getUserMedia 与 worklet 的
        // 这段时间」当成歌曲开头，整段人声于是被平移了同样的长度（本机 25 ms 起，冷启动可到数百毫秒）。
        const anchor = Math.max(0, this.position());
        const lateMs = Math.round((anchor - requestedAt) * 1000);
        console.info(
            `[Karaoke] 录音锚点 ${anchor.toFixed(3)}s（请求时 ${requestedAt.toFixed(3)}s，晚了 ${lateMs} ms）`
            + ` · 采集延迟 ${this.micCaptureLatencyMs()} ms · AEC ${this.micEchoCancellation() ? 'on' : 'off'}`
            + ` · ${this.frameCapture ? '人声按帧号' : this.micStream ? '双路 webm' : '只录伴奏'}`,
        );
        this.openSpan(anchor, 'take-start');
        return Boolean(this.micStream);
    }

    private openSpan(start: number, reason: string) {
        this.spanStart = start;
        // 按帧号录人声时不再开麦克风的 MediaRecorder：那一路只留给 worklet 起不来的兜底。
        this.pair = this.frameCapture ? null : makeRecorder(this.micStream);
        this.backPair = makeRecorder(this.backingStream);
        console.info(
            `[Karaoke] 录音段开 @${start.toFixed(3)}s（${reason}）`
            + ` mic=${this.pair ? 'on' : 'off'} backing=${this.backingStream ? 'on' : 'off'}`,
        );
    }

    private closeSpan(end: number, reason: string): void {
        // 暂停后没有开着的段：这一段已经在 pause() 里收尾，只把它的结束位置截到 cut。
        // 预览选句时播放头会往回走，多出来的人声不该进成品。
        if (this.paused) {
            const last = this.spans.at(-1);
            if (last) last.end = Math.min(last.end, Math.max(last.start, end));
            return;
        }
        const micPromise = stopRecorder(this.pair);
        const backingPromise = stopRecorder(this.backPair);
        this.pair = null;
        this.backPair = null;
        const spanEnd = Math.max(this.spanStart, Math.min(this.position(), end));
        this.spans.push({
            start: this.spanStart,
            end: spanEnd,
            blobs: Promise.all([micPromise, backingPromise]).then(([mic, backing]) => ({ mic, backing })),
        });
        console.info(
            `[Karaoke] 录音段关 @${spanEnd.toFixed(3)}s（${reason}）时长 ${(spanEnd - this.spanStart).toFixed(3)}s`,
        );
    }

    /**
     * 停当前段、按 cut 截断，然后从 cut 续录；暂停中只截断，不开新段（resume 才开）。
     * `backward` 是调用方给的跳转方向：往回跳要丢掉 cut 之后已经录下的人声（按帧号录的那条自己记着）。
     */
    rotate(cut: number, reason = 'seek', backward = false): void {
        if (!this.started) return;
        // 跳转后播放头要几十毫秒才真的落地：这段时间录进来的声音会被写进 cut，跳一次偏一次。
        // 主线程看不到 seek 究竟什么时候生效，这里只把差值记下来；按帧号录的那条靠锚点自动排除这段。
        const at = this.position();
        if (Math.abs(at - cut) > 0.02) {
            console.info(
                `[Karaoke] 断段时播放头在 ${at.toFixed(3)}s、目标是 ${cut.toFixed(3)}s`
                + `（差 ${Math.round((at - cut) * 1000)} ms，seek 可能还没落地）`,
            );
        }
        if (backward) this.frameCapture?.trimAt(cut);
        this.closeSpan(cut, reason);
        this.spanStart = Math.max(0, cut);
        if (!this.paused) this.openSpan(this.spanStart, reason);
    }

    /** 预览选句时暂停：这一段照常收尾，之后不再开新段。 */
    pause(): void {
        if (!this.started || this.paused) return;
        // 按帧号录的那条一直开着，暂停期间的声音要停收，否则预览时的试唱会进成品。
        this.frameCapture?.setEnabled(false);
        this.closeSpan(this.position(), 'pause');
        this.paused = true;
    }

    /** 从 cut 继续录。cut 是暂停时的播放头，也是新段的起点。 */
    resume(cut: number): void {
        if (!this.started || !this.paused) return;
        this.paused = false;
        this.frameCapture?.setEnabled(true);
        this.openSpan(Math.max(0, cut), 'resume');
    }

    /** 录到歌曲结尾。 */
    finish(): void {
        if (!this.started) return;
        if (!this.paused) this.closeSpan(this.position(), 'finish');
        // 按帧号录的那条一直开着：唱完就停，结算页背后的声音不该再进来。
        this.frameCapture?.setEnabled(false);
        this.started = false;
        this.paused = false;
    }

    /** 一次性出成品：准备两条轨，再按参数渲染。完成页会分别调用这两步来做实时预览。 */
    async mix(durationSec: number, params: MixParams): Promise<AudioBuffer> {
        const stems = await this.prepareStems(durationSec, params.delayMs, params.denoiseMode, [], params.presetId);
        if (!stems) throw new Error('没有可导出的录音数据');
        return renderMix(stems, params);
    }

    /**
     * 准备阶段（每场只做一次）：解码伴奏、按帧号拼人声、降噪、定成品区间。
     * 返回两条等长、已对齐的轨；之后改音量/混响都不用再跑这些重活。
     */
    async prepareStems(
        durationSec: number,
        delayMs: number,
        denoiseMode: VocalDenoiseMode,
        alignOffsets: readonly LineOffset[] = [],
        presetId: VocalPresetId = 'studio',
        correction?: { strength: number; excludeLines?: ReadonlySet<number>; targets: readonly CorrectTarget[] },
        /** RNNoise 干湿比（降噪档位）；默认 1 = 全湿，与旧行为一致。 */
        denoiseStrength = 1,
        /** 完成页的音色/均衡偏移（dB），叠在 preset 之上 */
        tone?: ToneTriple,
    ): Promise<MixStems | null> {
        // 成品率 = 播放端 AudioContext 的率（capturedPcm 就是设备率）；拿不到才退回 48k。
        // 这样 worklet 回传的伴奏是整数直拷，不做最近邻重采样，也不会有地板噪声式混叠。
        const player = getStemMixerPlayer();
        const sampleRate = player?.audioContext().sampleRate ?? FALLBACK_RATE;
        const factory = new OfflineAudioContext(2, 1, sampleRate);
        const spans = [...this.spans].sort((a, b) => a.start - b.start);
        const decoder = new OfflineAudioContext(2, 1, sampleRate);
        const decoded = await Promise.all(spans.map(async (span) => {
            const { mic, backing } = await span.blobs;
            const decode = async (blob: Blob | null): Promise<AudioBuffer | null> => {
                if (!blob || blob.size === 0) return null;
                try {
                    const decoded = await decoder.decodeAudioData(await blob.arrayBuffer());
                    return await resampleTo(decoded, sampleRate);
                }
                catch (error) { console.warn('[Karaoke] could not decode a recorded span', error); return null; }
            };
            const vocal = await decode(mic);
            const backingBuffer = await decode(backing);
            // 降噪失败不能毁掉整次结算：WASM 加载/处理出错就退回原始人声，照常出成品。
            let micBuffer = vocal;
            if (vocal && denoiseMode !== 'off') {
                try { micBuffer = await denoiseVocalMode(vocal, denoiseMode, denoiseStrength); }
                catch (error) { console.warn('[Karaoke] could not denoise a recorded span', error); }
            }
            return {
                span,
                mic: micBuffer,
                backing: backingBuffer,
                // 漂移日志用降噪前解出来的长度：降噪会改采样路径，不是我们要看的偏差。
                micSec: vocal ? vocal.length / vocal.sampleRate : 0,
                backingSec: backingBuffer ? backingBuffer.length / backingBuffer.sampleRate : 0,
            };
        }));

        // 人声先拼出来；成品时长与它无关，只看这一场录了多久（开始录制 → 点完成）。
        const composedVocal = await this.buildFrameVocal(durationSec, delayMs, denoiseMode, sampleRate, alignOffsets);
        // P3-1 修音：在链之前按音符谱把每条（没被勾掉的）句子的音高拉向目标。
        const vocal = composedVocal && correction && correction.strength > 0
            ? correctVocal(composedVocal, sampleRate, correction.targets, correction)
            : composedVocal;
        // 前奏/尾奏没唱的部分留在作品里：人声是静音，伴奏照常走。选段/剪切是另外的显式功能。
        const spanStart = spans.length ? Math.max(0, Math.min(...spans.map(span => span.start))) : 0;
        const spanEnd = spans.length ? Math.min(durationSec, Math.max(...spans.map(span => span.end))) : durationSec;
        const { start: clipStart, end: clipEnd } = clipRangeOf({ spanStart, spanEnd, durationSec });
        const frames = Math.max(1, Math.ceil((clipEnd - clipStart) * sampleRate));
        const backingClip = factory.createBuffer(2, frames, sampleRate);
        console.info(
            `[Karaoke] 成品区间 ${clipStart.toFixed(2)}-${clipEnd.toFixed(2)}s`
            + `（开始录制 → 点完成，原曲 ${durationSec.toFixed(1)}s，`
            + `时长 ${(clipEnd - clipStart).toFixed(2)}s）`,
        );

        // fromSec/toSec 是原曲时间，写出时减去成品的起点。所有来源（worklet PCM、解码段、整首缓存）
        // 都已重采样到 sampleRate，这里只做整数直拷：ratio===1，没有最近邻的地板噪声式混叠。
        const write = (source: AudioBuffer | null, fromSec: number, toSec: number, gain: number) => {
            if (!source) return;
            const from = Math.max(clipStart, fromSec);
            const to = Math.min(clipEnd, toSec);
            if (to <= from) return;
            const startFrame = Math.round((from - clipStart) * sampleRate);
            const outputFrames = Math.min(frames - startFrame, Math.round((to - from) * sampleRate));
            if (outputFrames <= 0) return;
            // 补偿量把整段往前挪时会挪到 0 之前：跳过源里对应的那几个采样，
            // 不能把源的第 0 个采样硬贴到 0 秒，那样等于没补偿。
            const skipped = Math.max(0, Math.round((from - fromSec) * sampleRate));
            for (let channel = 0; channel < 2; channel += 1) {
                const target = backingClip.getChannelData(channel);
                const data = source.getChannelData(Math.min(channel, source.numberOfChannels - 1));
                for (let i = 0; i < outputFrames; i += 1) {
                    const at = skipped + i;
                    if (at < source.length) target[startFrame + i] += data[at] * gain;
                }
            }
        };

        // 伴奏主来源：worklet 直接回传的第二路 PCM（不依赖 MediaStreamDestination 与解码）。
        // 退回旧的逐段 MediaRecorder 伴奏，最后才用缓存块还原的整首伴奏。
        // capturedPcm 已是设备率（= sampleRate），整数直拷；capturedBacking 是 44.1k 缓存，
        // 用它补跳过区间的空档之前先离线重采样到成品率。
        const pcmBacking = player?.capturedPcm(durationSec) ?? null;
        const fullBackingRaw = player?.capturedBacking(durationSec) ?? null;
        const fullBacking = fullBackingRaw ? await resampleTo(fullBackingRaw, sampleRate) : null;
        const pcmPeak = peakOf(pcmBacking);
        const recordedPeak = decoded.reduce((peak, item) => Math.max(peak, peakOf(item.backing)), 0);
        const micPeak = decoded.reduce((peak, item) => Math.max(peak, peakOf(item.mic)), 0);
        // 存在但静音的 Worklet PCM 不能顶掉真正录到的伴奏。
        const usePcm = pcmPeak > 0.001 && pcmPeak >= recordedPeak;
        decoded.forEach(({ span, mic, backing, micSec, backingSec }, index) => {
            const length = Math.max(0, Math.min(span.end, durationSec) - span.start);
            if (usePcm) write(pcmBacking, span.start, span.start + length, 1);
            else write(backing, span.start, span.start + length, 1);
            // delayMs 是「采样时间比歌曲时间晚多少」：评分端用 micTime = lyricTime - delayMs 对齐，
            // 成品里也要把人声往回挪同样多，两个方向必须一致，否则一边 50 ms 会变成 100 ms 错位。
            write(mic, span.start - delayMs / 1000, span.start + length - delayMs / 1000, 1);
            // 段时长是名义值，解出来的长度是实际值：差值就是这段在时间轴上真正偏了多少。
            // 分段录制的偏差逐段累积，跳转多几次就会看出来，所以每段都记一行。
            console.info(
                `[Karaoke] 段${index} ${span.start.toFixed(3)}-${(span.start + length).toFixed(3)}s`
                + ` 期望 ${length.toFixed(3)}s`
                + (micSec > 0
                    ? ` · 人声 ${micSec.toFixed(3)}s（${(micSec - length >= 0 ? '+' : '') + ((micSec - length) * 1000).toFixed(0)} ms）`
                    : '')
                + ` · 伴奏 ${backingSec.toFixed(3)}s（${(backingSec - length >= 0 ? '+' : '') + ((backingSec - length) * 1000).toFixed(0)} ms）`,
            );
        });
        // 跳过区间只补空档，不覆盖实际录到的伴奏和人声。
        const fill = fullBacking && peakOf(fullBacking) > 0.001 ? fullBacking : usePcm ? pcmBacking : null;
        if (fill) {
            for (const [from, to] of backingGapsOf(spans, durationSec)) write(fill, from, to, 1);
        }
        // 人声单独成一条轨：音量、混响留给完成页实时调。
        const vocalClip = factory.createBuffer(1, frames, sampleRate);
        const voiceTarget = vocalClip.getChannelData(0);
        if (vocal) {
            const offset = Math.round(clipStart * sampleRate);
            for (let i = 0; i < frames; i += 1) {
                const at = offset + i;
                voiceTarget[i] = at >= 0 && at < vocal.length ? vocal[at] : 0;
            }
            // P0-3：成品人声过与耳返同参数的链（EQ / 压缩 / 限幅 + de-esser + 激励器），
            // A/B 音色与动态才一致。离线渲染只在准备阶段跑一次；失败退回原始人声，不毁成品。
            try {
                const enhanced = await renderVocalChain(vocalClip, presetOf(presetId).chain, tone);
                voiceTarget.set(enhanced.getChannelData(0).subarray(0, frames));
            } catch (error) {
                console.warn('[Karaoke] 成品人声美化链失败，用原始人声', error);
            }
        }
        // P0-4：原唱人声 RMS / 伴奏 RMS 作声伴比初值的参考；伴奏用 worklet 回传的 PCM，
        // 没有缓存（没开分轨）时留 null，完成页保持 1:1。
        const referenceVocalRms = player?.capturedVocalRms() ?? 0;
        const referenceBackingRms = rmsOfBuffer(pcmBacking);
        const referenceRatio = referenceVocalRms > 0 && referenceBackingRms > 0
            ? referenceVocalRms / referenceBackingRms
            : null;
        console.info(
            `[Karaoke] stems: spans=${spans.length} duration=${durationSec.toFixed(1)}s`
            + ` clip=${(clipEnd - clipStart).toFixed(2)}s delayMs=${delayMs}`
            + ` pcmPeak=${pcmPeak.toFixed(4)} recordedPeak=${recordedPeak.toFixed(4)}`
            + ` micPeak=${micPeak.toFixed(4)} usePcm=${usePcm}`
            + ` referenceRatio=${referenceRatio?.toFixed(3) ?? 'n/a'}`,
        );
        return { clipStartSec: clipStart, backing: backingClip, vocal: vocalClip, reverbWet: new Map(), referenceRatio };
    }

    /**
     * 按帧号录的人声拼成一条与歌曲等长的单声道轨：每块用分轨 worklet 的锚点换算成歌曲时间，
     * 后到的覆盖先到的，往回跳之前的尾巴由 `trims` 清掉。没有这条链（退回 webm 分段）时返回 null。
     */
    private async buildFrameVocal(
        durationSec: number,
        delayMs: number,
        denoiseMode: VocalDenoiseMode,
        rate: number,
        lineOffsets: readonly LineOffset[] = [],
    ): Promise<Float32Array | null> {
        const capture = this.frameCapture;
        if (!capture) return null;
        const { chunks, trims } = capture.snapshot();
        if (chunks.length === 0) {
            console.warn('[Karaoke] 按帧号录的人声一块都没有，成品里只有伴奏');
            return null;
        }
        const anchors = (this.player ?? getStemMixerPlayer())?.anchors() ?? [];
        if (anchors.length === 0) {
            // 没有锚点就换算不出歌曲时间：宁可留空，也不把一整段人声糊到错的位置上。
            console.warn('[Karaoke] 没有起播锚点，按帧号录的人声无法落到歌曲时间轴上');
            return null;
        }
        let vocal = buildVocalTrack({
            chunks,
            anchors,
            trims,
            durationSec,
            sourceRate: capture.sampleRate,
            rate,
            // 麦克风比歌曲时间慢「采集延迟」这么多：整条往回挪。
            shiftSec: -delayMs / 1000,
            // P2-1 自动对齐的逐句残差：块按起点所在行再挪一次。
            lineOffsets,
        });
        if (denoiseMode !== 'off') {
            try {
                const buffer = new AudioBuffer({ numberOfChannels: 1, length: vocal.length, sampleRate: rate });
                buffer.getChannelData(0).set(vocal);
                vocal = (await denoiseVocalMode(buffer, denoiseMode)).getChannelData(0);
            } catch (error) {
                console.warn('[Karaoke] 按帧号录的人声降噪失败，用原始人声', error);
            }
        }
        console.info(
            `[Karaoke] 人声按帧拼装：${chunks.length} 块 · 锚点 ${anchors.length} 个 · 裁剪 ${trims.length} 次`
            + ` · ${capture.sampleRate} Hz → ${rate} Hz · 平移 ${delayMs} ms`
            + (lineOffsets.length > 0 ? ` · 逐句偏移 ${lineOffsets.length} 处` : ''),
        );
        return vocal;
    }

    /**
     * P2-1：跑一次自动对齐。用「未做延迟补偿、未降噪」的人声对原唱人声做包络互相关，
     * 返回整曲偏移与逐句残差；参考（原唱人声）拿不到、或这次 take 不是按帧录的，返回 null。
     * 只在用户点了「自动对齐」时跑，不进结算的常规路径。
     */
    async estimateAlign(durationSec: number, lines: readonly AlignLine[]): Promise<AlignResult | null> {
        const player = this.player ?? getStemMixerPlayer();
        if (!player) return null;
        const rate = player.audioContext().sampleRate;
        const vocal = await this.buildFrameVocal(durationSec, 0, 'off', rate);
        if (!vocal) {
            console.info('[Karaoke] 自动对齐跳过：这次 take 的人声不是按帧录的');
            return null;
        }
        const reference = player.capturedVocal(durationSec);
        if (!reference) {
            console.info('[Karaoke] 自动对齐跳过：没有原唱人声缓存（没开分轨）');
            return null;
        }
        const resampled = await resampleTo(reference, rate);
        const result = estimateAlignment(vocal, resampled.getChannelData(0), rate, lines);
        console.info(
            `[Karaoke] 自动对齐 ${result
                ? `整曲 ${result.globalMs} ms（置信 ${result.confidence.toFixed(2)}）· 逐句 ${result.perLine.length} 处`
                : '没有可信峰'}`,
        );
        return result;
    }

    dispose(): void {
        this.started = false;
        this.frameCapture?.dispose();
        this.frameCapture = null;
        getStemMixerPlayer()?.setMixCapture(false);
        void stopRecorder(this.pair);
        void stopRecorder(this.backPair);
        this.micStream?.getTracks().forEach(track => track.stop());
        this.micStream = null;
        this.backingStream = null;
        this.spans = [];
    }
}
