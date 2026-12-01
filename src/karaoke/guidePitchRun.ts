import { create } from 'zustand';

import { canRunDrumStem } from '../services/analysis/drumHits';
import { KARAOKE_GUIDE_PREFIX, legacyKaraokeGuideKeys } from '../services/analysis/beatGridKeys';
import { movingStemWindow, startStemReader, type StemReader } from '../services/analysis/stemPass';
import { releaseTrackStems, runTrackStems, stemTrackWanted, type StemTask } from '../services/analysis/trackStemRun';
import { getFromCache, removeFromCache, saveToCache } from '../services/db';
import { detectPitch, GUIDE_FPS, repairOctaveJumps } from './pitch';

// src/karaoke/guidePitchRun.ts
// K 歌的引导音高不再按字序号编一条假曲线：它从 htdemucs 的人声轨逐帧反推，和分轨调音台
// 共用同一趟分离（trackStemRun），不额外跑 GPU。人声轨按段分完就用 YIN 取一次基频，
// 只留下每帧的 MIDI 与清晰度（4 分钟约 24 KB），整首分完写进分析缓存，下次直接读。

const STEM_RATE = 44100;
/** 44.1 kHz 四取一：人声基频远低于 5.5 kHz，够用且把 YIN 的窗长降到 1/4。 */
const DOWN_STRIDE = 4;
const DOWN_RATE = STEM_RATE / DOWN_STRIDE;
const HOP = DOWN_RATE / GUIDE_FPS;
const WINDOW = 1024;
/** 一批处理多少帧后让出主线程，避免一整段的计算卡住画面。 */
const FRAMES_PER_YIELD = 240;

export interface KaraokeGuidePitch {
    /** 每帧的 MIDI；0 表示这一帧没有可靠基频。 */
    midi: Float32Array;
    /** 每帧的 YIN 清晰度 0..1。 */
    clarity: Float32Array;
    /** 每帧人声窗的 RMS：伴奏串轨时 YIN 仍会给高 clarity，能量门限才分得开。旧缓存没有这份数据。 */
    energy?: Float32Array;
}

export const GUIDE_PITCH_TASK = 'karaoke guide pitch';

type GuidePhase = 'idle' | 'loading' | 'ready' | 'unavailable';

export type KaraokeGuideState = {
    key: string | null;
    guide: KaraokeGuidePitch | null;
    phase: GuidePhase;
    /** 人声轨读到整首的几成（0..1）：面板用它显示「正在读人声 · 42%」。 */
    progress: number;
    set: (key: string, guide: KaraokeGuidePitch | null, phase: GuidePhase, progress?: number) => void;
    reset: (key: string) => void;
};

const createGuideStore = () => create<KaraokeGuideState>((set) => ({
    key: null,
    guide: null,
    phase: 'idle',
    progress: 0,
    set: (key, guide, phase, progress = phase === 'ready' ? 1 : 0) => set({ key, guide, phase, progress }),
    reset: () => set({ key: null, guide: null, phase: 'idle', progress: 0 }),
}));

type GuideStore = ReturnType<typeof createGuideStore>;

/**
 * 当前歌的引导音高：面板从这里取，分轨跑到哪儿、缓存有没有命中都写在这里。
 *
 * 挂在 globalThis 上而不是只做模块单例：开发时的热更新会重新执行这个模块，`KaraokeStage`
 * 拿到新副本、`useStemMixer` 还握着旧副本，分析往旧的那份写、面板盯新那份读 —— 面板就永远停在
 * 「正在读人声 0%」，一条引导音都没有。挂到全局后两个副本共用一份，生产包里只有一个副本，等价。
 */
const guideStoreHost = globalThis as typeof globalThis & { __foliaKaraokeGuideStore?: GuideStore };

export const useKaraokeGuideStore: GuideStore = guideStoreHost.__foliaKaraokeGuideStore
    ?? (guideStoreHost.__foliaKaraokeGuideStore = createGuideStore());

const yieldToUi = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

/**
 * 人声轨的音高提取任务：从 0 开始读整首的 mono 人声，沿分轨的同一趟 pass 走。
 * 每分出一段就把这一段里能定的帧填进数组，不攒整首 PCM。
 */
export const guidePitchTask = (key: string): StemTask<KaraokeGuidePitch | null> => ({
    kind: GUIDE_PITCH_TASK,
    claimant: 'stemMixer',
    open: ({ left }) => {
        const total = left.length;
        const frames = Math.ceil(total / (DOWN_STRIDE * HOP)) + 1;
        const midi = new Float32Array(frames);
        const clarity = new Float32Array(frames);
        const energy = new Float32Array(frames);
        let publishedAt = 0;
        /** 把已经读完的那一段先交给面板：引导音准从左往右长出来，不用等整首分完。 */
        const publish = (final: boolean, frame: number) => {
            const store = useKaraokeGuideStore.getState();
            if (store.key !== key) return;
            const now = performance.now();
            if (!final && now - publishedAt < 250) return;
            publishedAt = now;
            const fraction = frames > 0 ? Math.min(1, frame / frames) : 1;
            // 每次给一个新的对象：数组是就地填的，面板靠这一层引用变化重算音准带。
            store.set(key, { midi, clarity, energy }, final ? 'ready' : 'loading', final ? 1 : fraction);
        };

        /** 同一趟分轨 pass 上每个 source 一个 reader，carry 各自保留，帧序号对齐。 */
        const makeReader = (): { reader: StemReader; frame: () => number } => {
            /** carry 里第一个降采样点对应的降采样序号；值按绝对采样对齐，换移动窗也不会错。 */
            let carryStart = 0;
            let carry = new Float32Array(0);
            let frame = 0;
            let processedTo = 0;
            const reader: StemReader = {
                source: 'vocals',
                ...startStemReader(total, 0),
                window: movingStemWindow(total, 0, HOP * DOWN_STRIDE),
                read: async (final) => {
                    const { samples, base } = reader.window;
                    const from = Math.max(base, processedTo);
                    if (final <= from) return final;
                    processedTo = final;
                    const first = from - (from % DOWN_STRIDE);
                    const count = Math.floor((final - first) / DOWN_STRIDE);
                    if (count > 0) {
                        const next = new Float32Array(carry.length + count);
                        next.set(carry);
                        for (let i = 0; i < count; i += 1) {
                            const at = first + i * DOWN_STRIDE;
                            // 用 pass 拼好的那一轨（滑窗里已经是重叠相加后的值），不是未处理的原曲。
                            next[carry.length + i] = samples[at - base];
                        }
                        // 新拼的这一段从 first 起，前面还留着上一轮没读完的尾巴（carry.length 个点）：
                        // 数组开头对应的绝对序号要往回让这么多，否则第二段之后整个时间轴都会往前串，
                        // 尾巴上的窗会读到数组外面（RangeError）。
                        carryStart = first / DOWN_STRIDE - carry.length;
                        carry = next;
                    }
                    let processed = 0;
                    // `frame * HOP` 是绝对降采样序号，`carry[0]` 对应 `carryStart`。
                    while (frame * HOP + WINDOW <= carryStart + carry.length) {
                        const at = frame * HOP - carryStart;
                        const window = carry.subarray(at, at + WINDOW);
                        let power = 0;
                        for (let i = 0; i < window.length; i += 1) power += window[i] * window[i];
                        energy[frame] = Math.sqrt(power / window.length);
                        const pitch = detectPitch(window, DOWN_RATE);
                        midi[frame] = pitch?.midi ?? 0;
                        clarity[frame] = pitch?.clarity ?? 0;
                        frame += 1;
                        processed += 1;
                        if (processed >= FRAMES_PER_YIELD) {
                            await yieldToUi();
                            processed = 0;
                        }
                    }
                    // 留一点尾巴给下一窗，其余放掉；carryStart 跟着丢掉的点往前走。
                    const keep = WINDOW + HOP;
                    if (carry.length > keep) {
                        const dropped = carry.length - keep;
                        carry = carry.slice(dropped);
                        carryStart += dropped;
                    }
                    if (frame > 0) publish(false, frame);
                    return final;
                },
            };
            return { reader, frame: () => frame };
        };

        const vocals = makeReader();
        return {
            readers: [vocals.reader],
            finish: async () => {
                // 整首读完再做帧级八度修复：孤立跳八度的帧折回前后 0.65 秒的中位数，
                // 真正的八度换音（中位数也跟着走）保留。yIn 在人声轨上大约 4% 的帧会跳 ±12，
                // 不修的话引导带会隔一句冒出一个离群音符，纵轴也被它撑大。
                const repaired = repairOctaveJumps(midi, clarity, GUIDE_FPS);
                const guide: KaraokeGuidePitch = { midi, clarity, energy };
                publish(true, vocals.frame());
                await saveToCache(`${KARAOKE_GUIDE_PREFIX}${key}`, guide);
                const voiced: number[] = [];
                for (let i = 0; i < midi.length; i += 1) {
                    if (clarity[i] > 0.45 && midi[i] > 0) voiced.push(midi[i]);
                }
                voiced.sort((a, b) => a - b);
                const median = voiced.length ? voiced[voiced.length >> 1].toFixed(1) : '-';
                console.info(`[KaraokeGuide] ${key}: ${vocals.frame()} frames from the vocal stem, median MIDI ${median}, repaired ${repaired} octave jumps`);
                return guide;
            },
            stop: () => Promise.resolve(null),
        };
    },
});

/**
 * 缓存里有没有真正的音高：整条一个清晰的帧都没有，是旧版本（流式读取索引错位）写下的坏数据 ——
 * 读出来面板上一条引导音都画不出，还不会再重算。判成没有，删掉重来。
 */
const hasVoice = (guide: KaraokeGuidePitch): boolean => {
    for (let i = 0; i < guide.clarity.length; i += 1) {
        if (guide.clarity[i] > 0.4) return true;
    }
    return false;
};

/**
 * 取 `key` 的引导音高：先看缓存，再让这一趟分轨顺手算一次。
 * 只有调音台正在要这首歌、GPU 可用时才开跑；读不到时面板写明没有原唱分轨，不再用编出来的曲线顶替。
 */
export const loadKaraokeGuidePitch = async (
    key: string,
    readBytes: () => Promise<ArrayBuffer | null>,
): Promise<KaraokeGuidePitch | null> => {
    const store = useKaraokeGuideStore.getState();
    store.set(key, null, 'loading', 0);
    const cacheKey = `${KARAOKE_GUIDE_PREFIX}${key}`;
    const cached = await getFromCache<KaraokeGuidePitch>(cacheKey);
    if (cached && cached.midi.length > 0) {
        if (hasVoice(cached)) {
            if (useKaraokeGuideStore.getState().key === key) useKaraokeGuideStore.getState().set(key, cached, 'ready', 1);
            return cached;
        }
        await removeFromCache(cacheKey);
        console.info(`[KaraokeGuide] ${key}: dropped a cached pitch with no voice in it`);
    }
    // 缓存版本升级后新分析要跑几分钟；旧 guide 没有 energy/noiseEnergy，但 midi/clarity 仍可画，
    // 先用它兜住画面，新版本跑完再覆盖。
    let provisional: KaraokeGuidePitch | null = null;
    for (const legacyKey of legacyKaraokeGuideKeys(key)) {
        const old = await getFromCache<KaraokeGuidePitch>(legacyKey);
        if (old && old.midi.length > 0 && hasVoice(old)) { provisional = old; break; }
    }
    if (provisional && useKaraokeGuideStore.getState().key === key) {
        useKaraokeGuideStore.getState().set(key, provisional, 'loading', 0);
    }
    if (!canRunDrumStem() || !stemTrackWanted(key, 'stemMixer')) {
        if (useKaraokeGuideStore.getState().key === key) {
            useKaraokeGuideStore.getState().set(key, provisional, provisional ? 'ready' : 'unavailable', provisional ? 1 : 0);
        }
        return provisional;
    }
    const guide = await runTrackStems(key, readBytes, guidePitchTask(key));
    const answer = guide ?? provisional;
    if (useKaraokeGuideStore.getState().key === key) {
        useKaraokeGuideStore.getState().set(key, answer, answer ? 'ready' : 'unavailable', answer ? 1 : 0);
    }
    return answer;
};

/** 换歌或退出时让这一首的读取停下；缓存留着，下次直接从缓存拿。 */
export const releaseKaraokeGuidePitch = (key: string): void => {
    releaseTrackStems(key, GUIDE_PITCH_TASK);
};
