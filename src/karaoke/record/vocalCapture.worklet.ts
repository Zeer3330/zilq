// src/karaoke/record/vocalCapture.worklet.ts
// 麦克风 PCM 采集：输入人声、输出静音（节点挂在 destination 上只为被图拉着跑，听不到任何东西）。
// 每攒够 BLOCK 帧就回传一块 `{ from: currentFrame, data: Int16Array }`，帧号是 AudioContext 的绝对帧号，
// 与伴奏那条链共用同一个时钟 —— 导出时按帧号对齐，不再靠毫秒估计。
//
// 不 import 任何东西：这个文件单独打包给 audioWorklet.addModule。

declare const currentFrame: number;
declare function registerProcessor(name: string, ctor: unknown): void;
declare class AudioWorkletProcessor {
    readonly port: MessagePort;
}

export {};

/** 4096 帧 ≈ 85 ms：够大，每秒十来条消息；seek 时的误差上界也就这么多。 */
const BLOCK = 4096;

class VocalCaptureProcessor extends AudioWorkletProcessor {
    private enabled = false;
    private block = new Float32Array(BLOCK);
    private at = 0;
    /** 这一块第一个采样在 AudioContext 里的帧号；-1 表示下一帧到位时重取。 */
    private start = -1;

    constructor() {
        super();
        this.port.onmessage = (event: MessageEvent<{ type?: string; on?: boolean }>) => {
            const message = event.data;
            if (message?.type === 'capture') {
                // 关之前把半块发出去：切输入设备、暂停时不该丢掉已经录到的人声。
                this.flush();
                this.enabled = Boolean(message.on);
                this.start = -1;
            }
        };
    }

    private flush() {
        if (this.at <= 0 || this.start < 0) return;
        const data = new Int16Array(this.at);
        for (let i = 0; i < this.at; i += 1) {
            const sample = Math.max(-1, Math.min(1, this.block[i]));
            data[i] = sample < 0 ? sample * 0x8000 : sample * 0x7fff;
        }
        this.port.postMessage({ type: 'vocal', from: this.start, data }, [data.buffer]);
        this.at = 0;
        this.start = -1;
    }

    process(inputs: Array<Array<Float32Array | undefined>>, outputs: Float32Array[][]): boolean {
        outputs[0].forEach(channel => channel.fill(0));
        if (!this.enabled) return true;
        const input = inputs[0]?.[0];
        if (!input) return true;
        let taken = 0;
        while (taken < input.length) {
            if (this.at === 0) this.start = currentFrame + taken;
            const size = Math.min(input.length - taken, BLOCK - this.at);
            this.block.set(input.subarray(taken, taken + size), this.at);
            this.at += size;
            taken += size;
            if (this.at >= BLOCK) this.flush();
        }
        return true;
    }
}

registerProcessor('folia-vocal-capture', VocalCaptureProcessor);
