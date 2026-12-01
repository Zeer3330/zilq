import { describe, expect, it, vi } from 'vitest';

// test/unit/karaoke/vocalGuidePitch.test.ts
// 从人声轨反推引导音高：给一段已知音高的 mono 人声，任务要能把它读成对应 MIDI 帧。

vi.mock('../../../src/services/db', () => ({
    getFromCache: vi.fn(async () => null),
    saveToCache: vi.fn(async () => undefined),
}));

import { GUIDE_PITCH_TASK, guidePitchTask, useKaraokeGuideStore } from '../../../src/karaoke/guidePitchRun';

const tone = (seconds: number, hz: number): Float32Array => {
    const total = Math.round(seconds * 44100);
    const samples = new Float32Array(total);
    for (let i = 0; i < total; i += 1) samples[i] = Math.sin(2 * Math.PI * hz * i / 44100) * 0.5;
    return samples;
};

describe('人声轨反推引导音高', () => {
    it('把人声 stem 的连续帧读成 MIDI，帧数与 25 fps 对齐', async () => {
        const task = guidePitchTask('test-track');
        expect(task.kind).toBe(GUIDE_PITCH_TASK);
        const mono = tone(2, 261.63); // C4
        const opened = task.open({ key: 'test-track', left: mono, right: mono });
        const reader = opened.readers[0];
        reader.window.samples.set(mono);
        await reader.read(mono.length, true);
        const guide = await opened.finish();
        expect(guide).not.toBeNull();
        expect(guide?.midi.length).toBe(51);

        const voiced = Array.from(guide!.clarity)
            .map((clarity, index) => ({ clarity, midi: guide!.midi[index] }))
            .filter(frame => frame.clarity > 0.45 && frame.midi > 0);
        expect(voiced.length).toBeGreaterThan(10);
        const median = voiced.map(frame => frame.midi).sort((a, b) => a - b)[Math.floor(voiced.length / 2)];
        expect(median).toBeGreaterThan(59);
        expect(median).toBeLessThan(61);
    });

    it('读的过程中把已读完的一截交给面板，读完变成 ready', async () => {
        useKaraokeGuideStore.getState().set('progress-track', null, 'loading', 0);
        const task = guidePitchTask('progress-track');
        const mono = tone(2, 261.63);
        const opened = task.open({ key: 'progress-track', left: mono, right: mono });
        const reader = opened.readers[0];
        reader.window.samples.set(mono);
        await reader.read(Math.round(mono.length / 2), false);
        const midway = useKaraokeGuideStore.getState();
        expect(midway.phase).toBe('loading');
        expect(midway.guide).not.toBeNull();
        expect(midway.progress).toBeGreaterThan(0);
        expect(midway.progress).toBeLessThan(1);

        await reader.read(mono.length, true);
        await opened.finish();
        const done = useKaraokeGuideStore.getState();
        expect(done.phase).toBe('ready');
        expect(done.progress).toBe(1);
        expect(done.guide?.midi.length).toBeGreaterThan(10);
        // 分两截读进来，时间轴不能串：拼起来以后仍然是 C4。
        const voiced = Array.from(done.guide!.clarity)
            .map((clarity, index) => ({ clarity, midi: done.guide!.midi[index] }))
            .filter(frame => frame.clarity > 0.45 && frame.midi > 0);
        const median = voiced.map(frame => frame.midi).sort((a, b) => a - b)[Math.floor(voiced.length / 2)];
        expect(median).toBeGreaterThan(59);
        expect(median).toBeLessThan(61);
        useKaraokeGuideStore.getState().reset('progress-track');
    });

    it('分六段读进来，几乎每一帧都有音高（流式读取的时间轴不会串到数组外）', async () => {
        const task = guidePitchTask('stream-track');
        const mono = tone(3, 261.63);
        const opened = task.open({ key: 'stream-track', left: mono, right: mono });
        const reader = opened.readers[0];
        reader.window.samples.set(mono);
        const step = Math.round(44100 * 0.5);
        for (let final = step; final < mono.length; final += step) await reader.read(final, false);
        await reader.read(mono.length, true);
        const guide = await opened.finish();
        const voiced = Array.from(guide!.clarity).filter(clarity => clarity > 0.45).length;
        expect(voiced / guide!.midi.length).toBeGreaterThan(0.95);
    });
});
