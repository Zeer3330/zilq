import workletUrl from './vocalCapture.worklet.ts?worker&url';
import type { VocalChunk, VocalTrim } from './vocalTimeline';

// src/karaoke/record/vocalCapture.ts
// 主线程这一侧的麦克风 PCM 采集：把 worklet（vocalCapture.worklet.ts）挂到**播放伴奏的那个
// AudioContext** 上，收下按帧号打标的人声块。节点输出的是静音，接 destination 只是为了被图拉着跑。
//
// 这样人声与伴奏共用一个时钟，导出时按帧号对齐（vocalTimeline.ts），不再有编码器重启、
// 也不再有「等 getUserMedia 的那段时间被算进整段」这种偏移。

/** 同一个 context 只加载一次模块。 */
const modules = new WeakMap<AudioContext, Promise<void>>();
/** 一条 take 的软上限：超过就停止收，免得十分钟的歌把内存吃光。 */
const MAX_SECONDS = 30 * 60;

export class FrameVocalCapture {
    private readonly context: AudioContext;
    private readonly node: AudioWorkletNode;
    private source: MediaStreamAudioSourceNode | null = null;
    private chunks: VocalChunk[] = [];
    private trims: VocalTrim[] = [];
    private frames = 0;
    private full = false;
    private enabled = false;

    private constructor(context: AudioContext, node: AudioWorkletNode) {
        this.context = context;
        this.node = node;
    }

    /** 拿不到 context 的 audioWorklet、或者节点建不起来时返回 null，调用方退回按 webm 分段录。 */
    static async attach(context: AudioContext, stream: MediaStream): Promise<FrameVocalCapture | null> {
        try {
            let ready = modules.get(context);
            if (!ready) {
                ready = context.audioWorklet.addModule(workletUrl);
                modules.set(context, ready);
            }
            await ready;
            const node = new AudioWorkletNode(context, 'folia-vocal-capture', {
                numberOfInputs: 1,
                numberOfOutputs: 1,
                outputChannelCount: [2],
                channelCount: 1,
                channelCountMode: 'explicit',
            });
            const capture = new FrameVocalCapture(context, node);
            node.port.onmessage = (event: MessageEvent<{ type?: string; from?: number; data?: Int16Array }>) => {
                const data = event.data;
                if (data?.type !== 'vocal' || !data.data) return;
                if (capture.full) return;
                capture.chunks.push({ from: data.from ?? 0, data: data.data });
                capture.frames += data.data.length;
                if (capture.frames > MAX_SECONDS * context.sampleRate) {
                    capture.full = true;
                    console.warn('[Karaoke] 麦克风 PCM 已达上限，之后唱的不再录入');
                }
            };
            // 输出是静音，接到 destination 只是让这个节点被音频图拉着跑。
            node.connect(context.destination);
            capture.setMic(stream);
            return capture;
        } catch (error) {
            console.warn('[Karaoke] 按帧号采集麦克风不可用，退回 webm 分段录制', error);
            return null;
        }
    }

    /** 换麦克风时重接输入；传 null 只断开。断开会让 worklet 把半块先交出来，不跨设备拼一块。 */
    setMic(stream: MediaStream | null): void {
        if (this.source) {
            try { this.source.disconnect(); } catch { /* 已经断开 */ }
            this.source = null;
        }
        try { this.node.port.postMessage({ type: 'capture', on: this.enabled }); } catch { /* context 已关 */ }
        if (!stream) return;
        try {
            this.source = this.context.createMediaStreamSource(stream);
            this.source.connect(this.node);
        } catch (error) {
            console.warn('[Karaoke] 麦克风接不进采集节点', error);
            this.source = null;
        }
    }

    /** 暂停时停收（那一段不进成品），继续时再开。 */
    setEnabled(on: boolean): void {
        this.enabled = on;
        this.node.port.postMessage({ type: 'capture', on });
    }

    /**
     * 往回跳：把 `cutSec` 之后已经录下的清掉。用「第几块之前」记，导出时按块的顺序重放，
     * 不必在这里知道每块的歌曲时间（那是锚点的事）。
     */
    trimAt(cutSec: number): void {
        this.trims.push({ atChunk: this.chunks.length, cutSec });
    }

    snapshot(): { chunks: readonly VocalChunk[]; trims: readonly VocalTrim[] } {
        return { chunks: this.chunks, trims: this.trims };
    }

    get sampleRate(): number { return this.context.sampleRate; }

    get chunkCount(): number { return this.chunks.length; }

    dispose(): void {
        try { this.setEnabled(false); } catch { /* context 可能已经关了 */ }
        this.node.port.onmessage = null;
        this.setMic(null);
        try { this.node.disconnect(); } catch { /* 已经断开 */ }
        this.chunks = [];
        this.trims = [];
    }
}
