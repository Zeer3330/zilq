import { applySavedAudioOutputToContext } from '../../services/audioOutputSink';
import { loadReverbImpulse, reverbWet } from '../reverb';
import type { KaraokeReverb } from '../karaokeTake';
import { VOCAL_CHAIN_PARAMS } from '../record/vocalChain';
import { measureMonitorLatency } from './monitorDevices';
import type { MonitorLatency } from './monitorTypes';

// src/karaoke/monitor/monitorEngine.ts
// 耳返旁路：麦克风 → 高通 → 去浑浊 / 提清晰 → 轻压缩 → 限幅 →（+ 混响）→ 指定输出设备。
// 关掉时整条图拆掉，不影响评分和录音那条链。
//
// 这条链的顺序照 OBS 的麦克风滤镜：先修音色（EQ），再收动态（3:1 的压缩，不是 20:1 的硬限幅），
// 最后才限幅防削波。以前只有一个 threshold −6 dB、ratio 20:1 的压缩器：那是限幅器，会把辅音瞬态和
// 强弱全压平，听起来就是「闷、平、不像自己」。

const RAMP_SEC = 0.005;
const REVERB_RAMP_SEC = 0.08;
/** 混响前的预延迟：让直达声先出来，混响才不像糊在人声上。 */
const REVERB_PREDELAY_SEC = 0.018;

export type MonitorAttachResult = {
    sinkApplied: boolean;
    latency: MonitorLatency;
    /** 这次 attach 已被更新的请求取代；它的 context 已自行关闭，调用方不能把它当成成功。 */
    stale: boolean;
};

export class KaraokeMonitorEngine {
    private context: AudioContext | null = null;
    /** true：context 是播放端共用的，teardown 只断节点、绝不 close。 */
    private contextIsShared = false;
    private source: MediaStreamAudioSourceNode | null = null;
    private limiter: DynamicsCompressorNode | null = null;
    private gain: GainNode | null = null;
    private convolver: ConvolverNode | null = null;
    private wet: GainNode | null = null;
    private reverbMode: KaraokeReverb = 'off';
    /** attach 是异步的；快速切换设备时旧请求可能晚于新请求完成，靠它作废旧图。 */
    private generation = 0;

    get active(): boolean { return this.context !== null; }

    /** 建图；设置输出设备失败也保留默认设备上的耳返，通过返回值告知调用方。 */
    async attach(
        stream: MediaStream,
        outputDeviceId: string,
        volumePercent: number,
        reverb: KaraokeReverb = 'off',
        sharedContext: AudioContext | null = null,
    ): Promise<MonitorAttachResult> {
        const token = ++this.generation;
        await this.teardownNodes();
        // 耳返输出与伴奏播放是同一设备时共用播放 context：省一层输出缓冲，也不抢设备。
        // 共用时不 setSinkId（播放 context 已在正确设备），teardown 绝不 close 它。
        const context = sharedContext ?? new AudioContext({ latencyHint: 'interactive' });
        const sinkApplied = sharedContext
            ? true
            : await applySavedAudioOutputToContext(context, outputDeviceId);

        const source = context.createMediaStreamSource(stream);

        // EQ / 压缩 / 限幅的数值来自 vocalChain 的单一真源，成品离线链读同一组参数（P0-3）。
        // 80 Hz 以下只有隆隆声和手持噪声先切掉；250 Hz 一带是「闷」的来源，−3 dB；
        // 3 kHz 一带决定咬字清不清楚，+2.5 dB。3:1 软压缩收「忽大忽小」，最后限幅只在峰值工作。
        const chain = VOCAL_CHAIN_PARAMS;
        const highpass = context.createBiquadFilter();
        highpass.type = 'highpass';
        highpass.frequency.value = chain.highpassHz;
        const mud = context.createBiquadFilter();
        mud.type = 'peaking';
        mud.frequency.value = chain.mud.frequencyHz;
        mud.Q.value = chain.mud.q;
        mud.gain.value = chain.mud.gainDb;
        const presence = context.createBiquadFilter();
        presence.type = 'peaking';
        presence.frequency.value = chain.presence.frequencyHz;
        presence.Q.value = chain.presence.q;
        presence.gain.value = chain.presence.gainDb;

        const compressor = context.createDynamicsCompressor();
        compressor.threshold.value = chain.compressor.thresholdDb;
        compressor.knee.value = chain.compressor.kneeDb;
        compressor.ratio.value = chain.compressor.ratio;
        compressor.attack.value = chain.compressor.attackSec;
        compressor.release.value = chain.compressor.releaseSec;

        const limiter = context.createDynamicsCompressor();
        limiter.threshold.value = chain.limiter.thresholdDb;
        limiter.knee.value = chain.limiter.kneeDb;
        limiter.ratio.value = chain.limiter.ratio;
        limiter.attack.value = chain.limiter.attackSec;
        limiter.release.value = chain.limiter.releaseSec;

        const gain = context.createGain();
        gain.gain.value = Math.max(0, Math.min(100, volumePercent)) / 100;

        const preDelay = context.createDelay(0.1);
        preDelay.delayTime.value = REVERB_PREDELAY_SEC;
        const convolver = context.createConvolver();
        const wet = context.createGain();
        wet.gain.value = reverbWet(reverb);

        source.connect(highpass).connect(mud).connect(presence).connect(compressor).connect(limiter);
        limiter.connect(gain);
        limiter.connect(preDelay).connect(convolver).connect(wet).connect(gain);
        gain.connect(context.destination);
        await context.resume().catch(() => undefined);

        const latency = measureMonitorLatency(context, stream.getAudioTracks()[0] ?? null);
        if (token !== this.generation) {
            // 旧图作废：共用播放 context 时不能 close，必须把这条链的每个节点都断开，
            // 否则 gain→destination 会一直挂在播放图上（静音但泄漏，换几次设备堆几张图）。
            [source, highpass, mud, presence, compressor, limiter, gain, preDelay, convolver, wet]
                .forEach(node => node.disconnect());
            if (!sharedContext) await context.close().catch(() => undefined);
            return { sinkApplied, latency, stale: true };
        }

        this.context = context;
        this.contextIsShared = sharedContext !== null;
        this.source = source;
        this.limiter = limiter;
        this.gain = gain;
        this.convolver = convolver;
        this.wet = wet;
        void this.applyReverb(reverb, true);
        return { sinkApplied, latency, stale: false };
    }

    /**
     * 换混响档：只换冲激响应和湿声比例，不重建整张图。
     * 界面上的三档以前没有任何节点读，现在监听和成品用的是同一组参数（karaoke/reverb.ts）。
     */
    setReverb(mode: KaraokeReverb): void {
        if (!this.context || !this.wet) return;
        void this.applyReverb(mode, false);
    }

    private async applyReverb(mode: KaraokeReverb, immediate: boolean): Promise<void> {
        const context = this.context;
        const convolver = this.convolver;
        const wet = this.wet;
        if (!context || !convolver || !wet) return;
        const generation = this.generation;
        if (this.reverbMode === mode && !immediate) return;
        this.reverbMode = mode;
        // 湿声比例先平滑到位；IR 异步加载完成后再换 convolver.buffer（加载期间沿用上一条）。
        const target = reverbWet(mode);
        const now = context.currentTime;
        wet.gain.cancelScheduledValues(now);
        if (immediate) {
            wet.gain.setValueAtTime(target, now);
        } else {
            wet.gain.setValueAtTime(wet.gain.value, now);
            wet.gain.linearRampToValueAtTime(target, now + REVERB_RAMP_SEC);
        }
        if (mode === 'off') return;
        const impulse = await loadReverbImpulse(context, mode);
        // 加载期间可能已经拆图或换档：节点/代次对不上就不要把旧 IR 写进新图。
        if (generation !== this.generation || this.convolver !== convolver || this.reverbMode !== mode) return;
        convolver.buffer = impulse;
    }

    /** 5 ms ramp 避免爆音；关耳返不在这里静音，直接 detach 拆图。 */
    setVolume(percent: number): void {
        if (!this.context || !this.gain) return;
        const target = Math.max(0, Math.min(100, percent)) / 100;
        const now = this.context.currentTime;
        this.gain.gain.cancelScheduledValues(now);
        this.gain.gain.setValueAtTime(this.gain.gain.value, now);
        this.gain.gain.linearRampToValueAtTime(target, now + RAMP_SEC);
    }

    async setOutputDevice(deviceId: string): Promise<boolean> {
        if (!this.context) return false;
        return applySavedAudioOutputToContext(this.context, deviceId);
    }

    latencyOf(track: MediaStreamTrack | null): MonitorLatency {
        return measureMonitorLatency(this.context, track);
    }

    async detach(): Promise<void> {
        this.generation += 1;
        await this.teardownNodes();
    }

    private async teardownNodes(): Promise<void> {
        const context = this.context;
        const wasShared = this.contextIsShared;
        const source = this.source;
        const limiter = this.limiter;
        const gain = this.gain;
        const convolver = this.convolver;
        const wet = this.wet;
        this.context = null;
        this.contextIsShared = false;
        this.source = null;
        this.limiter = null;
        this.gain = null;
        this.convolver = null;
        this.wet = null;
        this.reverbMode = 'off';
        if (!context) return;
        try {
            source?.disconnect();
            limiter?.disconnect();
            gain?.disconnect();
            convolver?.disconnect();
            wet?.disconnect();
        } catch {
            // 节点可能已经随 context 关闭断开；拆图不该因为重复清理丢异常。
        }
        // 共用播放 context 时只断节点：close 会把伴奏一起掐掉。
        if (!wasShared) await context.close().catch(() => undefined);
    }
}
