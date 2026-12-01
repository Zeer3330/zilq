import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, Check, ChevronRight, Film, Headphones, Mic2, Pin, RotateCcw, SlidersHorizontal, Sparkles, VolumeX, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import type { Line } from '../types';
import { PlayerState } from '../types';
import {
    selectDisplayCoverUrl,
    selectDisplayDuration,
    selectDisplayLyrics,
    selectDisplaySong,
    usePlaybackStore,
} from '../stores/usePlaybackStore';
import { currentTime } from '../stores/motionSignals';
import { readLiveLyricTime } from '../components/app/backgroundThrottling/backgroundLyricHoldStore';
import { useStemMixerStore } from '../stores/useStemMixerStore';
import { buildWordGraphemeTimings } from '../utils/lyrics/graphemeTiming';
import { errorMessage } from '../utils/errorText';
import { useKaraokeStore } from './useKaraokeStore';
import { takeResumePoint } from './karaokeResume';
import { useKaraokeStageStore } from './karaokeStageStore';
import { asSegmentResult, foldSemitones, gradeOf, scoreWindow, type LiveScore, type PitchPoint } from './scoring';
import { buildPitchEnvelope, detectPitch, guideChars, lyricLinesOf, pitchRangeOf, shiftEnvelopeMidi } from './pitch';
import { useKaraokeGuideStore } from './guidePitchRun';
import { noteScoreCharsOfLine, noteScoreTargets, type KaraokeNoteScore } from './lyricAlign';
import { loadKaraokeNoteScore } from './noteScoreRun';
import { lineOffsetsOf, type AlignLine } from './record/autoAlign';
import { seekKaraokeToLyric, lyricIndexAt } from './seekToLyric';
import { useKaraokeSettingsStore, guideGainOfPercent } from './karaokeSettingsStore';
import { guideGainOfTarget, initialSmartGuideState, nextGuideGain, type SmartGuideState } from './smartGuide';
import { correctTargetsOf } from './record/pitchCorrect';
import { recordMv } from './mv/mvRecorder';
import type { VocalPresetId } from './presets/presetTypes';
import { useAppViewStore } from '../stores/useAppViewStore';
import { cueAt, cuePointsOf, sectionStartsOf, type KaraokeCue } from './cue';
import LyricPicker from './LyricPicker';
import MvBackgroundPanel from './MvBackgroundPanel';
import {
    totalKaraokeScore,
    useKaraokeTakeStore,
    type KaraokeReverb,
    type KaraokeSegmentResult,
} from './karaokeTake';
import { audioBufferToWav, KaraokeRecorder } from './record/karaokeRecorder';
import { tiltTone, toneOf, type EqPresetId } from './finish/eqPresets';
import type { ToneTriple } from './record/vocalChain';
import type { VocalDenoiseMode } from './record/vocalDenoise';
import { initialGainsFromRatio, renderMix, type MixStems } from './record/mixStems';
import { resolveEchoCancellation } from './monitor/monitorDevices';
import { useKaraokeMonitorSettingsStore } from './monitor/monitorSettings';
import { useKaraokeMonitor } from './monitor/useKaraokeMonitor';
import { useInputHealth } from './monitor/useInputHealth';
import MonitorDrawer from './monitor/MonitorDrawer';
import { registerKaraokeExportSurface } from './exportSurface';
import FinishPanel from './finish/FinishPanel';
import './finish/finish.css';
import MixPreview from './settle/MixPreview';
import type { AlignNotice } from './settle/alignNotice';
import './karaokeStage.css';

// src/karaoke/KaraokeStage.tsx
// 播放页上的独立 K 歌舞台侧窗。它不占 UnifiedPanel 的页签，切走面板也不会结束会话。
// 三态（展开 / 专注 / 白条）只写 karaokeStageStore，绝不动 karaokeActive；
// 会话只有三条退出路：头部退出、底栏麦克风、结算完成。

/** 完成页当前的音色：8 组预设基线 + 低沉↔明亮偏移。所有重渲染入口都读这里，避免各拼一份。 */
const currentTone = (): ToneTriple => {
    const take = useKaraokeTakeStore.getState();
    return tiltTone(toneOf(take.eqId), take.toneTilt);
};

type KaraokeStageProps = {
    isDaylight: boolean;
    onSeek: (timeSec: number) => void;
    /** 预览选句、完成本曲时要停住主播放（K 歌里伴奏不该在背后继续走）。 */
    onPause: () => void;
    onResume: () => void;
};

type TakeResult = {
    total: number;
    segments: KaraokeSegmentResult[];
    bestCombo: number;
    /** 完成页先只出成绩；成品要等调完混音参数、点了「生成成品」才有。 */
    wav?: Blob;
    url?: string;
    durationSec: number;
    /** 重混时要按原曲长度铺时间轴（成品只截真正唱到的那一段，不能拿它当输入）。 */
    songDurationSec: number;
    /** 结算时的延迟补偿快照：唱完监听一停 delayMs 会被清零，重混要沿用同一份。 */
    delayMs: number;
    /** 结算时的混响档位快照，重混沿用。 */
    reverb: KaraokeReverb;
};

const EMPTY_SCORE: LiveScore = { pitch: 0, rhythm: 0, completeness: 0, breath: 0, technique: 0, score: 0, sung: 0, total: 0 };
const WINDOW_SEC = 8.5;
/** 面板上的 mm:ss。 */
const mmss = (seconds: number): string => {
    const safe = Number.isFinite(seconds) && seconds > 0 ? Math.floor(seconds) : 0;
    return `${String(Math.floor(safe / 60)).padStart(2, '0')}:${String(safe % 60).padStart(2, '0')}`;
};

/**
 * 开发期给 CDP 看的是「真正画到画布上的值」，不是重新算一遍的东西：
 * 纵轴、每个引导音符的 x/y、每个实时点的 x/y、以及每个歌词字拿到的音高和来源。
 * 这样调算法时一条命令就能看出音高是否合理、有没有字缺音符。
 */
type GuideDrawDebug = {
    now: number; from: number; to: number;
    width: number; height: number; low: number; high: number;
    notes: Array<{ start: number; end: number; midi: number; line: number; source: string; x0: number; x1: number; y: number; hit: boolean }>;
    mic: Array<{ t: number; midi: number; raw: number; x: number; y: number }>;
    chars: Array<{ char: string; start: number; end: number; line: number; midi: number | null; source: string }>;
    coverage: { total: number; withPitch: number; missing: number; bySource: Record<string, number> };
};
const debugHost = globalThis as typeof globalThis & { __foliaGuideDraw?: GuideDrawDebug };

const GRADE_CLASS: Record<string, string> = {
    S: '#ffd98a', A: '#8fd0e8', B: '#6fe3bd', C: '#ffc46b', D: '#e08b84',
};

const KaraokeWords: React.FC<{
    line: Line;
    refs: React.RefObject<Array<HTMLSpanElement | null>>;
    accent: string;
}> = ({ line, refs, accent }) => {
    const graphemes = useMemo(() => line.words.flatMap(word => buildWordGraphemeTimings(word)), [line]);
    refs.current.length = graphemes.length;
    return (
        <div className="kstage-cur">
            {graphemes.map((g, index) => (
                <span
                    key={`${index}-${g.char}`}
                    ref={(element) => { refs.current[index] = element; }}
                    className="kstage-ch"
                >
                    {g.char}
                    <span className="kstage-ch-fill" style={{ color: accent }}>{g.char}</span>
                </span>
            ))}
        </div>
    );
};

const KaraokeStage: React.FC<KaraokeStageProps> = ({ isDaylight, onSeek, onPause, onResume }) => {
    const { t } = useTranslation();
    // MV 背景现在是宿主内置功能：桌面端有那座桥就出这颗按钮（关着也能进面板打开）。
    const mvPanelAvailable = typeof window !== 'undefined' && Boolean(window.electron?.videoBackground);
    const lyrics = usePlaybackStore(selectDisplayLyrics);
    const song = usePlaybackStore(selectDisplaySong);
    const coverUrl = usePlaybackStore(selectDisplayCoverUrl);
    const storeDuration = usePlaybackStore(selectDisplayDuration);
    const lines = useMemo(() => lyrics?.lines ?? [], [lyrics]);
    const duration = storeDuration > 0 ? storeDuration : Math.max(1, lines.at(-1)?.endTime ?? 0);
    // 全曲的引导音高带：只来自原唱的人声分轨。分轨没读到之前是空的，宁可不出音准轨，
    // 也不用编出来的曲线顶替 —— 那样唱的人是在跟着一段跟伴奏无关的假旋律走。
    const vocalGuide = useKaraokeGuideStore(state => state.guide);
    const guidePhase = useKaraokeGuideStore(state => state.phase);
    const guideProgress = useKaraokeGuideStore(state => state.progress);
    // 升降调：伴奏与引导人声在 worklet 里移调，评分/目标带也要平移同样的半音，检测值不动。
    const key = useKaraokeTakeStore(state => state.key);
    // 音高只从人声分轨取；正文歌词作为允许出音的闸门（署名/歌曲信息行不算），
    // 歌词尾音再长也不会把已结束的人声拉长。
    const envelope = useMemo(
        () => shiftEnvelopeMidi(buildPitchEnvelope(vocalGuide, lines), key),
        [lines, vocalGuide, key],
    );
    // 哪些行该提示一次算好（看引导音的间隔）：逐帧只查这几个下标，见 cue.ts。
    const cuePoints = useMemo(() => cuePointsOf(lines, envelope), [lines, envelope]);
    // 段落编号仍用旧口径（原唱停过一段），和起唱提示分开。
    const sectionStarts = useMemo(() => sectionStartsOf(lines, envelope), [lines, envelope]);
    // P2-2：逐字对齐的音符谱（按曲目缓存）。读不到时全部退回行级时间与引导带，功能不回归。
    const guideKey = useKaraokeGuideStore(state => state.key);
    const [noteScore, setNoteScore] = useState<KaraokeNoteScore | null>(null);
    const noteScoreRef = useRef<KaraokeNoteScore | null>(null);
    noteScoreRef.current = noteScore;
    useEffect(() => {
        let cancelled = false;
        setNoteScore(null);
        void loadKaraokeNoteScore(guideKey, vocalGuide, lines).then((score) => {
            if (!cancelled) setNoteScore(score);
        });
        return () => { cancelled = true; };
    }, [guideKey, vocalGuide, lines]);
    // 评分目标：有音符谱用谱（音符比逐帧更稳），没有就用引导带。两者都要随升降调平移目标 midi；
    // 音符谱是并发的 B4 工作、这里统一在消费端按 key 平移，避免谱里存的是原调而评分比的是移调后的伴奏。
    const scoreNotes = useMemo(() => {
        const targets = noteScoreTargets(noteScore, envelope);
        return key === 0 ? targets : targets.map(note => ({ ...note, midi: note.midi + key }));
    }, [noteScore, envelope, key]);
    // CDP 调试用：每个正文歌词字所在的时刻，人声轨里有没有音符（查表，不插值）。
    const charPitches = useMemo(() => guideChars(lines, vocalGuide), [lines, vocalGuide]);

    const view = useKaraokeStageStore(state => state.view);
    const setView = useKaraokeStageStore(state => state.setView);
    const pinned = useKaraokeStageStore(state => state.pinned);
    const togglePinned = useKaraokeStageStore(state => state.togglePinned);
    const drawer = useKaraokeStageStore(state => state.drawer);
    const setDrawer = useKaraokeStageStore(state => state.setDrawer);
    const currentView = useAppViewStore(state => state.view);

    // 离开播放页就收起：侧窗、钉住、抽屉都不该跟着到别的页面上。
    // 回来时不自动展开 —— 保持收起，由右侧白条或悬停打开。
    useEffect(() => {
        if (currentView === 'player') return;
        const stage = useKaraokeStageStore.getState();
        stage.setView('collapsed');
        stage.setPinned(false);
        stage.setDrawer(null);
    }, [currentView]);

    const combo = useKaraokeTakeStore(state => state.combo);
    const segments = useKaraokeTakeStore(state => state.segments);
    const denoiseMode = useKaraokeTakeStore(state => state.denoiseMode);
    const guideOn = useKaraokeTakeStore(state => state.guideOn);
    // 延迟由耳返 Hook 按实测写入 store：保存成品和音准对齐读的都是同一个值。
    const delayMs = useKaraokeTakeStore(state => state.delayMs);
    const reverb = useKaraokeTakeStore(state => state.reverb);
    const presetId = useKaraokeTakeStore(state => state.presetId);
    const eqId = useKaraokeTakeStore(state => state.eqId);
    const toneTilt = useKaraokeTakeStore(state => state.toneTilt);
    const smartGuideOn = useKaraokeTakeStore(state => state.smartGuideOn);
    /** P2-1 的逐句偏移：结算页「按句」一行读它，手动微调会清空（以手动为准）。 */
    const alignOffsets = useKaraokeTakeStore(state => state.alignOffsets);
    const guideGainPercent = useKaraokeSettingsStore(state => state.guideGainPercent);
    const pitchCorrect = useKaraokeSettingsStore(state => state.pitchCorrect);
    /** 修音里被逐句勾掉的行（默认全修）。 */
    const [excludedLines, setExcludedLines] = useState<ReadonlySet<number>>(new Set());
    /** 结算页里「要修音」的行：正文歌词行去掉被勾掉的；勾选态只改这一份。 */
    const repairLines = useMemo(() => {
        const picked = new Set<number>();
        lyricLinesOf(lines).forEach(({ index }) => {
            if (!excludedLines.has(index)) picked.add(index);
        });
        return picked;
    }, [excludedLines, lines]);
    const toggleRepairLine = useCallback((index: number) => {
        setExcludedLines((previous) => {
            const next = new Set(previous);
            if (next.has(index)) next.delete(index);
            else next.add(index);
            return next;
        });
    }, []);

    /** P3-1：修音参数。强度 0 或没有音符谱时不修（返回 undefined，准备阶段走原路径）。 */
    const correctionOf = useCallback(() => {
        if (pitchCorrect <= 0 || !noteScore) return undefined;
        const targets = correctTargetsOf(
            noteScore.notes,
            lyricLinesOf(lines).map(({ line, index }) => ({ start: line.startTime, end: line.endTime, index })),
        );
        return { strength: pitchCorrect / 100, excludeLines: excludedLines, targets };
    }, [excludedLines, lines, noteScore, pitchCorrect]);

    const [lineIndex, setLineIndex] = useState(-1);
    const [live, setLive] = useState<LiveScore>(EMPTY_SCORE);
    /** 进度条的秒数：只在整秒变化时更新，不跟着 100 ms 的评分档抖。 */
    const [clock, setClock] = useState(0);
    const clockRef = useRef(-1);
    const [hasMic, setHasMic] = useState(false);
    const [pickOpen, setPickOpen] = useState(false);
    const [pickIndex, setPickIndex] = useState(-1);
    const [cue, setCue] = useState<KaraokeCue | null>(null);
    const [result, setResult] = useState<TakeResult | null>(null);
    const [saved, setSaved] = useState(false);
    /** 准备一次就够的两条轨；完成页调音量/混响只重渲染，不再解码、不再拼人声。 */
    const [stems, setStems] = useState<MixStems | null>(null);
    const [vocalGain, setVocalGain] = useState(1);
    const [backingGain, setBackingGain] = useState(1);
    const [rendering, setRendering] = useState(false);
    /** 用户点过「生成成品」才算能保存；之后改参数要重新点。 */
    const [generated, setGenerated] = useState(false);
    /** P2-1 自动对齐：跑的时候禁用按钮，结果用一行提示说明（数值与句数）。 */
    const [aligning, setAligning] = useState(false);
    const [alignNotice, setAlignNotice] = useState<AlignNotice | null>(null);
    /** 智能伴唱是否正在把原唱推起来（界面百分比）；0 = 没在渐入。只在目标变化时更新。 */
    const [guideFade, setGuideFade] = useState(0);
    /** 每唱完一段弹出的本段分数（「+80」）。seq 让同分段连着出现时也能重播动画。 */
    const [segmentPop, setSegmentPop] = useState<{ score: number; seq: number } | null>(null);
    /** P3-2：多格式导出与 MV 录制的状态（同一时间只跑一个，按钮据此禁用）。 */
    const [exporting, setExporting] = useState<string | null>(null);
    const [exportNote, setExportNote] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
    /** 保存到 K 歌作品：写入中禁用按钮，失败要留在页面上说清楚（不能安静地当成功）。 */
    const [saving, setSaving] = useState(false);
    const [saveNote, setSaveNote] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
    /** 完成面板的三步流：成绩 → 混音 → 导出，切场景时归 1。 */
    const [mvProgress, setMvProgress] = useState<number | null>(null);
    /** 片段重唱：选段与录制状态（选段只是 UI，录制才动音频） */
    const [retakeRange, setRetakeRange] = useState<{ from: number; to: number } | null>(null);
    const [retaking, setRetaking] = useState(false);
    const retakeRef = useRef<{ from: number; to: number; start: number; end: number } | null>(null);
    const finishRetakeRef = useRef<() => void>(() => undefined);

    const accent = isDaylight ? '#c9502c' : '#ff8a65';
    const recorderRef = useRef<KaraokeRecorder | null>(null);
    const analyserRef = useRef<{ context: AudioContext; source: MediaStreamAudioSourceNode; analyser: AnalyserNode; data: Float32Array<ArrayBuffer> } | null>(null);
    const charRefs = useRef<Array<HTMLSpanElement | null>>([]);
    const bandRef = useRef<HTMLDivElement | null>(null);
    const exportRef = useRef<HTMLDivElement | null>(null);
    const canvasRef = useRef<HTMLCanvasElement | null>(null);
    /** 实时预览的 object URL：换一份就回收上一份，卸载/重唱时再回收最后一份。 */
    const previewUrlRef = useRef<string | null>(null);
    /** 每次结算/清场加一：慢的准备工作回来时别把上一场的两条轨塞给这一场。 */
    const takeSeqRef = useRef(0);
    const historyRef = useRef<PitchPoint[]>([]);
    const indexRef = useRef(-1);
    const finishingRef = useRef(false);
    const slimTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    /** 手动微调延迟：滑杆连续拖动只合并成一次重做两轨。 */
    const delayTimerRef = useRef<number | null>(null);
    /** 音色滑杆同理：连续拖动只在停手后重做一次两轨。 */
    const toneTimerRef = useRef<number | null>(null);
    /** 防抖到期时要调「当前这一版」的重做（它闭包里带着最新的 result.delayMs），不能存旧闭包。 */
    const reprepareRef = useRef<() => void>(() => undefined);
    const wheelRef = useRef(0);
    /** 预览是否已经打开（滚轮事件里读，避免同一帧的第二次滚动又走「打开」那一支）。 */
    const pickOpenRef = useRef(false);
    /** 预览：进入前的播放状态与播放头，取消时照着还原。 */
    const pickWasPlayingRef = useRef(false);
    const pickPauseAtRef = useRef(0);
    /** 跳转后要强制倒数的那一句；过了它的起点就清掉。 */
    const cueLineRef = useRef<number | null>(null);
    // 播放控制从 props 来，每帧的帧循环不该因它换标识而重建：通过 ref 读最新的那个。
    const pauseRef = useRef(onPause);
    const resumeRef = useRef(onResume);
    const seekRef = useRef(onSeek);
    pauseRef.current = onPause;
    resumeRef.current = onResume;
    seekRef.current = onSeek;
    // 音准板的纵轴：跟着窗口里的音符走（写死 58–70 会让整首低音区的歌落到画布外面）。
    // 目标范围每帧算一次、当前范围缓动过去，避免换行时整块图上下跳。
    const rangeRef = useRef<{ low: number; high: number } | null>(null);
    // 画音高带的函数定义在帧循环之后，用 ref 转发，避免 effect 的依赖数组在 render 阶段踩 TDZ。
    const drawPitchRef = useRef<(now: number) => void>(() => undefined);
    /** P2-5 智能伴唱的纯状态机与「上次写进调音台的目标」：只在目标离散变化时写 gain。 */
    const smartGuideRef = useRef<SmartGuideState>(initialSmartGuideState);
    const smartTargetRef = useRef(0);

    const monitor = useKaraokeMonitor({ recorderRef, hasMic });

    // 进入会话时把偏好落到会话态：preset 决定成品人声链，智能伴唱是这次唱不唱它的开关。
    useEffect(() => {
        const take = useKaraokeTakeStore.getState();
        take.setPresetId(useKaraokeSettingsStore.getState().preset);
        take.setSmartGuideOn(useKaraokeSettingsStore.getState().smartGuide);
    }, []);

    // 命令面板的「打开 K 歌导出」只认这份登记：没有结算结果时不注册，命令自然不可用。
    useEffect(() => registerKaraokeExportSurface(() => Boolean(result)), [result]);

    const inputHealth = useInputHealth({ analyserRef, active: hasMic });

    /** 一次会话从 0:00 开始：进直播、清空旧 take、双路录音同时起。 */
    useEffect(() => {
        const startPosition = () => currentTime.get();
        onSeek(0);
        const take = useKaraokeTakeStore.getState();
        take.beginTake(duration);
        const recorder = new KaraokeRecorder();
        recorderRef.current = recorder;
        // 权限还没给，设备名拿不到：先按外放保守开 AEC，Hook 枚举到耳机后再重建 track 修正。
        const saved = useKaraokeMonitorSettingsStore.getState();
        const initialAec = resolveEchoCancellation(saved.processing, false);
        let disposed = false;
        void recorder.start(startPosition, initialAec, saved.inputDeviceId).then((mic) => {
            if (!disposed) setHasMic(mic);
        });

        return () => {
            disposed = true;
            recorder.dispose();
            recorderRef.current = null;
            void analyserRef.current?.context.close().catch(() => undefined);
            analyserRef.current = null;
            if (slimTimerRef.current) clearTimeout(slimTimerRef.current);
            if (delayTimerRef.current) {
                window.clearTimeout(delayTimerRef.current);
                delayTimerRef.current = null;
            }
            if (toneTimerRef.current) {
                window.clearTimeout(toneTimerRef.current);
                toneTimerRef.current = null;
            }
        };
    }, [duration, onSeek]);

    /**
     * 会话结束（KaraokeStage 随 karaokeActive 一起卸载）：结算流程走完的那次退出要把播放头放回
     * 进 K 歌前的位置。只在真退出时动手 —— karaokeActive 还是 true 说明这只是 React 的假卸载
     * （StrictMode 双挂载），会话还在，不能拿备忘里的旧位置去跳。
     */
    useEffect(() => () => {
        if (useKaraokeStore.getState().karaokeActive) return;
        const point = takeResumePoint(selectDisplaySong(usePlaybackStore.getState()));
        if (!point) return;
        // onSeek 在暂停态会自己恢复播放；resume 再兜一次外部 / HiFi 那两条路由。
        seekRef.current(point.timeSec);
        resumeRef.current();
    }, []);

    // 麦克风分析器：拿到流就建；不接 destination，避免回授。
    // 输入处理策略切换会重建 track（micEpoch +1），旧 source 绑的是已停的流，必须跟着换。
    useEffect(() => {
        const previous = analyserRef.current;
        if (previous) {
            previous.source.disconnect();
            previous.analyser.disconnect();
            void previous.context.close().catch(() => undefined);
            analyserRef.current = null;
        }
        if (!hasMic) return undefined;
        const stream = recorderRef.current?.micStreamForAnalysis();
        if (!stream) return undefined;
        const context = new AudioContext();
        const source = context.createMediaStreamSource(stream);
        const analyser = context.createAnalyser();
        analyser.fftSize = 2048;
        source.connect(analyser);
        void context.resume().catch(() => undefined);
        analyserRef.current = { context, source, analyser, data: new Float32Array(new ArrayBuffer(analyser.fftSize * Float32Array.BYTES_PER_ELEMENT)) };
        // 开发时用 CDP 检查这条链路：麦克风电平、逐帧音高曲线、当前纵轴范围。
        if (import.meta.env.DEV) {
            (window as unknown as { __karaokeDebug?: unknown }).__karaokeDebug = { analyser, history: historyRef, range: rangeRef };
        }
        return () => {
            source.disconnect();
            analyser.disconnect();
            void context.close().catch(() => undefined);
            analyserRef.current = null;
            if (import.meta.env.DEV) delete (window as unknown as { __karaokeDebug?: unknown }).__karaokeDebug;
        };
    }, [hasMic, monitor.micEpoch]);

    /** 结算：停录音 → 按绝对时间混音 → 播放成品。 */
    const finishTake = useCallback(async () => {
        if (finishingRef.current) return;
        finishingRef.current = true;
        const take = useKaraokeTakeStore.getState();
        // 完成本曲时原唱（引导人声）不该还在混音里：成品要的是唱的人自己的声音。
        // 录音旁路本来就不含原唱（worklet 的第二路输出），这里再把实时这一路关掉，
        // 结算页背后继续放的那几秒也不会冒出原唱。
        // 不看 guideOn：智能伴唱可能已经把推子推起来（开关是关的、增益不是 0），也要一并归零。
        take.setGuideOn(false);
        // 只改内存：会话里的推子都不落盘，退出时整份还原（见 useKaraokeStore 的注释）。
        useStemMixerStore.getState().handleSetStemMixerGain('vocals', 0);
        take.stopRecording();
        // 唱完就停监听：结算页背后的麦克风不该继续往耳朵里送声音。
        take.setMonitorOn(false);
        // 唱完了就停在这里：主播放不暂停的话，伴奏会在结算页背后继续放到结尾，然后把队列推进下一首。
        pauseRef.current();
        if (indexRef.current >= 0 && lines[indexRef.current]) {
            const old = lines[indexRef.current];
            const graphemes = old.words.flatMap(word => buildWordGraphemeTimings(word));
            const finalScore = scoreWindow(historyRef.current, scoreNotes, old.startTime, Math.min(readLiveLyricTime(), old.endTime), envelope);
            if (finalScore.sung > 0) {
                take.finishSegment(asSegmentResult(indexRef.current, graphemes.length, finalScore));
            }
        }
        try {
            recorderRef.current?.finish();
            const finalTake = useKaraokeTakeStore.getState();
            // 完成页先只出成绩：混音（音量、混响）留给用户在这里调，不再自动出成品。
            setResult({
                total: totalKaraokeScore(finalTake.segments, finalTake.bestCombo),
                segments: finalTake.segments,
                bestCombo: finalTake.bestCombo,
                durationSec: duration,
                songDurationSec: duration,
                delayMs: take.delayMs,
                reverb: take.reverb,
            });
            setSaved(false);
            setGenerated(false);
            setDrawer(null);
            const seq = ++takeSeqRef.current;
            const prepared = await recorderRef.current?.prepareStems(
                duration,
                take.delayMs,
                finalTake.denoiseMode,
                finalTake.alignOffsets,
                finalTake.presetId,
                correctionOf(),
                finalTake.denoiseStrength,
                currentTone(),
            );
            if (seq !== takeSeqRef.current) return;
            if (prepared) {
                // P0-4：按原唱的声伴比给推子一个接近原唱的初值，用户仍可再拖。
                const gains = initialGainsFromRatio(prepared.referenceRatio);
                setVocalGain(gains.vocalGain);
                setBackingGain(gains.backingGain);
                setStems(prepared);
            } else console.warn('[Karaoke] 没有可用的录音数据，完成页无法预览成品');
        } catch (error) {
            console.warn('[Karaoke] could not prepare the take for mixing', error);
        }
    }, [correctionOf, duration, envelope, lines, scoreNotes, setDrawer]);

    /** 每帧：行切换、逐字填充、音高采样、分段评分；React state 只按 6~7 fps 更新。 */
    useEffect(() => {
        let raf = 0;
        let lastUi = 0;
        let lastCanvas = 0;

        const tick = (now: number) => {
            // 结算面板开着（finished）就不再算分：那 10 fps 的 setLive / setCue 会把整套结算列表
            // 跟着重渲染。循环本身留着，重唱（finishingRef 归 false）时原地恢复。
            if (finishingRef.current) {
                raf = requestAnimationFrame(tick);
                return;
            }
            const lyricTime = readLiveLyricTime();
            let found = -1;
            for (let i = 0; i < lines.length; i += 1) {
                if (lines[i].startTime <= lyricTime) found = i;
            }
            const current: Line | undefined = found >= 0 ? lines[found] : undefined;

            if (found !== indexRef.current) {
                if (indexRef.current >= 0 && lines[indexRef.current]) {
                    const old = lines[indexRef.current];
                    const oldGraphemes = old.words.flatMap(word => buildWordGraphemeTimings(word));
                    const resultScore = scoreWindow(historyRef.current, scoreNotes, old.startTime, Math.min(lyricTime, old.endTime), envelope);
                    if (resultScore.sung > 0) {
                        const segment = asSegmentResult(indexRef.current, oldGraphemes.length, resultScore);
                        const retake = retakeRef.current;
                        if (retake && indexRef.current >= retake.from && indexRef.current <= retake.to) {
                            // 片段重唱：同一句按 index 覆盖，不能 append，否则这句分数算两次。
                            useKaraokeTakeStore.getState().retakeSegment(segment);
                        } else {
                            useKaraokeTakeStore.getState().finishSegment(segment);
                        }
                        // 这一句唱完了：在分数区弹一下本段得分（「+80」），不用等整首结束。
                        setSegmentPop(prev => ({ score: segment.score, seq: (prev?.seq ?? 0) + 1 }));
                    }
                }
                indexRef.current = found;
                setLineIndex(found);
            }

            // 麦克风每帧都取，不再依赖「当前有没有歌词行」：前奏/间奏也留下连续曲线。
            // 采样比听到的晚一点（采集 + 分析一帧），按耳返抽屉里校准过的延迟把它对回歌曲时间轴，
            // 否则音准分永远比歌词慢半拍（Nightingale 也是这么做的）。
            const analyser = analyserRef.current;
            if (analyser) {
                const micTime = lyricTime - useKaraokeTakeStore.getState().delayMs / 1000;
                analyser.analyser.getFloatTimeDomainData(analyser.data);
                const pitch = detectPitch(analyser.data, analyser.context.sampleRate);
                if (pitch) {
                    const previous = historyRef.current.at(-1);
                    // 逐帧 YIN 会抖 ±0.2 个半音，偶尔整八度翻一次。按上一帧折回同八度再一阶低通，
                    // 曲线和评分吃到的都是平滑后的值，唱滑音时仍能跟上。
                    const midi = previous && micTime - previous.t < 0.3
                        ? previous.midi + foldSemitones(pitch.midi - previous.midi) * 0.42
                        : pitch.midi;
                    // P2-7：同一帧的 RMS 一起记下，长音气息与动态才有数据可用。
                    let power = 0;
                    for (let i = 0; i < analyser.data.length; i += 1) power += analyser.data[i] * analyser.data[i];
                    const energy = Math.sqrt(power / analyser.data.length);
                    historyRef.current.push({ t: micTime, midi, clarity: pitch.clarity, energy });
                }
                while (historyRef.current.length > 1 && historyRef.current[0].t < micTime - 12) historyRef.current.shift();
            }

            // 逐字填充直接改 CSS 变量，不走 React。
            if (current) {
                // P2-2：有音符谱就用谱里的逐字时间（字跟着音走），没有退回行级字时间。
                const noteChars = noteScoreCharsOfLine(noteScoreRef.current, found);
                const graphemes = noteChars ?? current.words.flatMap(word => buildWordGraphemeTimings(word))
                    .map(item => ({ char: item.char, start: item.startTime, end: item.endTime }));
                for (let i = 0; i < graphemes.length; i += 1) {
                    const g = graphemes[i];
                    const span = g.end - g.start;
                    const progress = span > 0 ? Math.max(0, Math.min(1, (lyricTime - g.start) / span)) : 0;
                    charRefs.current[i]?.style.setProperty('--kp', progress.toFixed(3));
                    charRefs.current[i]?.classList.toggle('kstage-singing', progress > 0 && progress < 1);
                }
            }

            // 滑动窗口评分：每 100 ms 重算一次，分数跟着嗓音实时走，而不是行末才动一下。
            if (now - lastUi > 100) {
                lastUi = now;
                setLive(scoreWindow(historyRef.current, scoreNotes, lyricTime - 2.5, lyricTime, envelope));
                // 进度条只按整秒更新：拖一格进度就重渲染一次面板没必要。
                const wholeSecond = Math.floor(lyricTime);
                if (wholeSecond !== clockRef.current) {
                    clockRef.current = wholeSecond;
                    setClock(wholeSecond);
                }
                // P2-5 智能伴唱：跑调/漏唱 300 ms 后原唱渐入，回准 500 ms 后渐出。
                // 只在这一个 100 ms 档里决策；目标离散变化时才写调音台（worklet 自己平滑）。
                const takeState = useKaraokeTakeStore.getState();
                if (takeState.smartGuideOn && !takeState.guideOn) {
                    const note = scoreNotes.find(item => lyricTime >= item.start && lyricTime <= item.end) ?? null;
                    const latest = historyRef.current.at(-1);
                    const voiced = Boolean(latest && lyricTime - latest.t < 0.3 && latest.clarity > 0.5);
                    const centsDev = note && latest && voiced
                        ? foldSemitones(latest.midi - note.midi) * 100
                        : null;
                    const step = nextGuideGain(smartGuideRef.current, {
                        now,
                        centsDev,
                        voiced,
                        noteActive: Boolean(note),
                        manualOverride: false,
                    });
                    smartGuideRef.current = step.state;
                    if (step.target !== smartTargetRef.current) {
                        smartTargetRef.current = step.target;
                        const gain = guideGainOfTarget(
                            step.target,
                            guideGainOfPercent(useKaraokeSettingsStore.getState().guideGainPercent),
                        );
                        useStemMixerStore.getState().handleSetStemMixerGain('vocals', gain);
                        // 面板上那颗「原唱渐入 n%」：只在目标离散变化时更新，跟着 100 ms 档走。
                        setGuideFade(Math.round(gain * 50));
                    }
                } else {
                    // 手动开了原唱或换成关档：策略交出推子，提示一起收掉（同值时 React 自己跳过）。
                    smartGuideRef.current = initialSmartGuideState;
                    smartTargetRef.current = 0;
                    setGuideFade(0);
                }
                // 起唱提示：预览跳转的那一句强制倒数，其余只在引导音停了 10 秒以上的下一句前 3 秒出现。
                const forced = cueLineRef.current;
                const nextCue = cueAt(cuePoints, lyricTime, forced ?? undefined);
                if (forced !== null) {
                    const forcedStart = cuePoints.noteStartByLine.get(forced) ?? lines[forced]?.startTime;
                    if (forcedStart !== undefined && lyricTime >= forcedStart) cueLineRef.current = null;
                }
                setCue(prev => (
                    prev?.lineIndex === nextCue?.lineIndex && prev?.secondsLeft === nextCue?.secondsLeft ? prev : nextCue
                ));
            }

            if (now - lastCanvas > 33) {
                lastCanvas = now;
                drawPitchRef.current(lyricTime);
            }

            const retakeState = retakeRef.current;
            if (retakeState && currentTime.get() >= retakeState.end) finishRetakeRef.current();
            if (!finishingRef.current && currentTime.get() >= duration - 0.12) void finishTake();
            raf = requestAnimationFrame(tick);
        };
        raf = requestAnimationFrame(tick);
        return () => cancelAnimationFrame(raf);
    }, [lines, envelope, cuePoints, sectionStarts, duration, scoreNotes, finishTake]);

    /** 固定播放头的连续音高带：音符从右往左掠过，唱过的曲线不断行。 */
    const drawPitch = (now: number) => {
        const canvas = canvasRef.current;
        if (!canvas) return;
        const width = canvas.clientWidth;
        const height = canvas.clientHeight;
        if (width <= 0 || height <= 0) return;
        const dpr = Math.min(2, window.devicePixelRatio || 1);
        if (canvas.width !== Math.round(width * dpr)) {
            canvas.width = Math.round(width * dpr);
            canvas.height = Math.round(height * dpr);
        }
        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.clearRect(0, 0, width, height);

        const headRatio = 0.3;
        const from = now - WINDOW_SEC * headRatio;
        const to = now + WINDOW_SEC * (1 - headRatio);
        const xOf = (timeSec: number) => ((timeSec - from) / WINDOW_SEC) * width;

        // 这一屏里真正有音符的区间：引导带与实时曲线共用同一条纵轴。
        const visible: typeof envelope = [];
        envelope.forEach((note) => {
            if (note.end < from || note.start > to) return;
            visible.push(note);
        });

        // 实时点按「同一时刻的引导音」折回同一八度再画 —— 低八度唱同一条旋律时曲线要和引导音
        // 叠在一起才看得出准不准。折的只是画法：评分走 foldSemitones，本来就与八度无关。
        const points = historyRef.current.filter(point => point.t >= from && point.t <= to && point.clarity > 0.32);
        const noteAtTime = (timeSec: number) => {
            for (let i = 0; i < visible.length; i += 1) {
                const note = visible[i];
                if (timeSec >= note.start - 0.12 && timeSec <= note.end + 0.12) return note;
            }
            return null;
        };
        const anchorAt = (timeSec: number) => {
            const direct = noteAtTime(timeSec);
            if (!direct) return null;
            // 用前后半秒的引导音中位数做锚：单点唱到换行、音高刚跳变时，折八度的判断不会来回翻。
            const around = visible
                .filter(note => (note.start + note.end) / 2 >= timeSec - 0.5 && (note.start + note.end) / 2 <= timeSec + 0.5)
                .map(note => note.midi)
                .sort((a, b) => a - b);
            return around.length ? around[around.length >> 1] : direct.midi;
        };
        const drawn = points.map((point) => {
            const anchor = anchorAt(point.t);
            const midi = anchor !== null ? point.midi + 12 * Math.round((anchor - point.midi) / 12) : point.midi;
            return { t: point.t, midi };
        });

        // 纵轴取窗口前后各 1.5 s 的音，缓动也放慢：音符进出画面时整块图不会突然上下窜。
        // 一段没有音符（前奏、间奏）时保持原纵轴，不再跳回写死的 58–70。
        const context = envelope.filter(note => note.end >= from - 1.5 && note.start <= to + 1.5);
        const pitches = [...context.map(note => note.midi), ...drawn.map(point => point.midi)];
        const previous = rangeRef.current;
        const target = pitches.length > 0 ? pitchRangeOf(pitches) : previous ?? { low: 58 + key, high: 70 + key };
        rangeRef.current = previous
            ? { low: previous.low + (target.low - previous.low) * 0.12, high: previous.high + (target.high - previous.high) * 0.12 }
            : target;
        const { low, high } = rangeRef.current;
        const span = Math.max(6, high - low);
        const margin = Math.min(8, height * 0.1);
        const yOf = (midiValue: number) => {
            const ratio = Math.max(0, Math.min(1, (midiValue - low) / span));
            return height - margin - ratio * (height - margin * 2);
        };

        ctx.strokeStyle = 'rgba(255,255,255,0.05)';
        ctx.lineWidth = 1;
        for (let i = 1; i < 5; i += 1) {
            ctx.beginPath();
            ctx.moveTo(0, (height / 5) * i + 0.5);
            ctx.lineTo(width, (height / 5) * i + 0.5);
            ctx.stroke();
        }

        // 引导音符：人声轨一截音一段水平虚线，音高不同就自然形成台阶（这是要的效果）。
        // 只有「差一点」的相邻音才在 buildPitchEnvelope 里并成一截，画面上不会连成一条曲线。
        const noteDebug: GuideDrawDebug['notes'] = [];
        visible.forEach((note) => {
            const x0 = Math.max(-4, xOf(note.start));
            const x1 = Math.min(width + 4, xOf(note.end));
            const y = yOf(note.midi);
            const hit = historyRef.current.some(point => point.clarity > 0.5
                && Math.abs(point.t - note.start) < 0.4
                && Math.abs(foldSemitones(point.midi - note.midi)) < 2);
            noteDebug.push({ start: note.start, end: note.end, midi: note.midi, line: note.line, source: note.source, x0, x1, y, hit });
            // 引导音符画成圆角短条而不是虚线：一截音一段条，够粗才看得清往哪儿唱，
            // 又不至于连成一条曲线（相邻同音在 buildPitchEnvelope 里已经并过）。
            // 最窄 10 px 而不是 6 px：120 ms 的短音在 400 宽的面板上原来只有 5 px，画出来是个点，
            // 看着像离群噪声；给个最小可见宽度，短音也是「一段」。
            const barHeight = hit ? 9 : 7;
            const barWidth = Math.max(10, x1 - x0);
            ctx.beginPath();
            if (typeof ctx.roundRect === 'function') {
                ctx.roundRect(x0, y - barHeight / 2, barWidth, barHeight, barHeight / 2);
            } else {
                ctx.rect(x0, y - barHeight / 2, barWidth, barHeight);
            }
            ctx.fillStyle = hit ? 'rgba(111,227,189,0.64)' : 'rgba(255,255,255,0.27)';
            ctx.fill();
            if (hit) {
                // 唱准的那一截再描一道亮边：和实时的绿色曲线叠在一起也不糊。
                ctx.strokeStyle = 'rgba(111,227,189,0.92)';
                ctx.lineWidth = 1;
                ctx.stroke();
            }
        });

        // 实时音高：断唱处断开，其余连成一条连续轨迹；孤立的一帧也点出来，
        // 否则刚开口那一下看不见任何东西，会以为麦克风没在工作。
        ctx.lineJoin = 'round';
        ctx.lineCap = 'round';
        const trace = (runPoints: typeof drawn) => {
            ctx.beginPath();
            if (runPoints.length === 1) {
                ctx.moveTo(xOf(runPoints[0].t), yOf(runPoints[0].midi));
            } else if (runPoints.length === 2) {
                ctx.moveTo(xOf(runPoints[0].t), yOf(runPoints[0].midi));
                ctx.lineTo(xOf(runPoints[1].t), yOf(runPoints[1].midi));
            } else {
                // 经过中点的二次曲线：逐帧音高有 ±0.1 个半音的抖动，直线连起来会很毛躁，
                // 中点二次曲线既跟得上滑音，过渡也自然。
                ctx.moveTo(xOf(runPoints[0].t), yOf(runPoints[0].midi));
                for (let i = 1; i < runPoints.length - 1; i += 1) {
                    const current = runPoints[i];
                    const next = runPoints[i + 1];
                    ctx.quadraticCurveTo(
                        xOf(current.t), yOf(current.midi),
                        (xOf(current.t) + xOf(next.t)) / 2, (yOf(current.midi) + yOf(next.midi)) / 2,
                    );
                }
                const last = runPoints[runPoints.length - 1];
                ctx.lineTo(xOf(last.t), yOf(last.midi));
            }
            ctx.strokeStyle = 'rgba(111,227,189,0.16)';
            ctx.lineWidth = 8;
            ctx.stroke();
            ctx.strokeStyle = 'rgba(172,255,229,0.98)';
            ctx.lineWidth = 2.4;
            ctx.stroke();
        };
        let run: typeof drawn = [];
        const flush = () => {
            if (run.length === 1) {
                ctx.fillStyle = 'rgba(172,255,229,0.9)';
                ctx.beginPath();
                ctx.arc(xOf(run[0].t), yOf(run[0].midi), 2, 0, Math.PI * 2);
                ctx.fill();
            } else if (run.length > 1) {
                trace(run);
            }
            run = [];
        };
        drawn.forEach((point, i) => {
            if (i === 0 || point.t - drawn[i - 1].t > 0.22) flush();
            run.push(point);
        });
        flush();

        // 固定播放头（SingStar / 酷狗 K 歌的做法）：线不动，音符和曲线向左移动。
        const headX = Math.round(width * headRatio) + 0.5;
        ctx.strokeStyle = 'rgba(255,255,255,0.55)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(headX, 0);
        ctx.lineTo(headX, height);
        ctx.stroke();
        ctx.fillStyle = 'rgba(255,255,255,0.9)';
        ctx.beginPath();
        ctx.moveTo(headX - 5, 1);
        ctx.lineTo(headX + 5, 1);
        ctx.lineTo(headX, 8);
        ctx.closePath();
        ctx.fill();

        if (import.meta.env.DEV) {
            const bySource: Record<string, number> = {};
            charPitches.forEach((item) => { bySource[item.source] = (bySource[item.source] ?? 0) + 1; });
            debugHost.__foliaGuideDraw = {
                now, from, to, width, height, low, high,
                notes: noteDebug,
                mic: drawn.map((point, i) => ({ t: point.t, midi: point.midi, raw: points[i].midi, x: xOf(point.t), y: yOf(point.midi) })),
                chars: charPitches,
                coverage: {
                    total: charPitches.length,
                    withPitch: charPitches.filter(item => item.midi !== null).length,
                    missing: charPitches.filter(item => item.midi === null).length,
                    bySource,
                },
            };
        }
    };

    drawPitchRef.current = drawPitch;

    /**
     * 完成页的实时预览：两条轨只在唱完时准备一次，改音量/混响只做几次数组加法。
     * 连续拖动用 150 ms 合并，松手后马上听到新效果。
     * 延迟（delayMs）不进依赖：它在准备阶段已经把两条轨对好了，renderMix 拿到只当快照，
     * 每拖一格重跑一遍整曲离线渲染是白费功夫（真正重对齐由 changeDelay 触发 prepareStems）。
     */
    const previewDelayMs = result?.delayMs ?? 0;
    const hasResult = result !== null;
    useEffect(() => {
        if (!stems || !hasResult) return;
        let cancelled = false;
        const timer = setTimeout(() => {
            setRendering(true);
            void (async () => {
                try {
                    const buffer = await renderMix(stems, {
                        delayMs: previewDelayMs,
                        denoiseMode: useKaraokeTakeStore.getState().denoiseMode,
                        reverb,
                        vocalGain,
                        backingGain,
                    });
                    if (cancelled) return;
                    const wav = audioBufferToWav(buffer);
                    const url = URL.createObjectURL(wav);
                    if (previewUrlRef.current) URL.revokeObjectURL(previewUrlRef.current);
                    previewUrlRef.current = url;
                    setResult(prev => (prev ? { ...prev, wav, url, durationSec: buffer.duration } : prev));
                    // 每次预览都对应一组新参数：之前生成的成品作废，得重新点一次。
                    setGenerated(false);
                    setSaved(false);
                } catch (error) {
                    console.warn('[Karaoke] 实时预览混音失败', error);
                } finally {
                    if (!cancelled) setRendering(false);
                }
            })();
        }, 150);
        return () => { cancelled = true; clearTimeout(timer); };
    }, [stems, hasResult, reverb, vocalGain, backingGain]);

    // 换源时的接续播放交给 MixPreview（它自己记位置与播放状态），这里只管回收旧 URL。
    useEffect(() => () => {
        if (previewUrlRef.current) URL.revokeObjectURL(previewUrlRef.current);
    }, []);

    /** 降噪是准备阶段的参数（要跑 WASM/门），换档时重做一次两条轨，预览会跟着更新。 */
    const setDenoise = useCallback(async (mode: VocalDenoiseMode) => {
        useKaraokeTakeStore.getState().setDenoiseMode(mode);
        setRendering(true);
        try {
            const take = useKaraokeTakeStore.getState();
            const prepared = await recorderRef.current?.prepareStems(
                result?.songDurationSec ?? 0,
                previewDelayMs,
                mode,
                take.alignOffsets,
                take.presetId,
                correctionOf(),
                take.denoiseStrength,
                currentTone(),
            );
            if (prepared) setStems(prepared);
        } catch (error) {
            console.warn('[Karaoke] 切换降噪失败', error);
        } finally {
            setRendering(false);
        }
    }, [correctionOf, result?.songDurationSec, previewDelayMs]);

    /**
     * P2-1 自动对齐：拿这条 take 的人声和原唱人声比包络，整曲偏移写 delayMs、逐句残差写 alignOffsets，
     * 然后按新参数重做一次两条轨（预览会跟着更新）。没有分轨参考时如实提示，不改任何值。
     */
    const runAutoAlign = useCallback(async () => {
        const recorder = recorderRef.current;
        if (!recorder || aligning) return;
        const tookDuration = result?.songDurationSec ?? duration;
        const alignLines: AlignLine[] = lyricLinesOf(lines).map(({ line, index }) => ({
            index,
            start: line.startTime,
            end: line.endTime,
        }));
        setAligning(true);
        setAlignNotice(null);
        try {
            const estimate = await recorder.estimateAlign(tookDuration, alignLines);
            if (!estimate) {
                setAlignNotice({ kind: 'failed' });
                return;
            }
            const take = useKaraokeTakeStore.getState();
            const offsets = lineOffsetsOf(estimate, alignLines);
            take.setDelayMs(estimate.globalMs);
            take.setAlignOffsets(offsets);
            setResult(prev => (prev ? { ...prev, delayMs: estimate.globalMs } : prev));
            const prepared = await recorder.prepareStems(
                tookDuration,
                estimate.globalMs,
                take.denoiseMode,
                offsets,
                take.presetId,
                correctionOf(),
                take.denoiseStrength,
                currentTone(),
            );
            if (prepared) setStems(prepared);
            setGenerated(false);
            setAlignNotice({ kind: 'applied', ms: estimate.globalMs, lines: offsets.length });
        } catch (error) {
            console.warn('[Karaoke] 自动对齐失败', error);
            setAlignNotice({ kind: 'failed' });
        } finally {
            setAligning(false);
        }
    }, [aligning, correctionOf, duration, lines, result?.songDurationSec]);

    /** P3-1：按当前强度与勾选重做两条轨（只重渲染，不重新解码）。 */
    const applyCorrection = useCallback(async () => {
        if (!stems) return;
        setRendering(true);
        try {
            const take = useKaraokeTakeStore.getState();
            const prepared = await recorderRef.current?.prepareStems(
                result?.songDurationSec ?? duration,
                result?.delayMs ?? 0,
                take.denoiseMode,
                take.alignOffsets,
                take.presetId,
                correctionOf(),
                take.denoiseStrength,
                currentTone(),
            );
            if (prepared) setStems(prepared);
            setGenerated(false);
        } catch (error) {
            console.warn('[Karaoke] 应用修音失败', error);
        } finally {
            setRendering(false);
        }
    }, [stems, result?.songDurationSec, result?.delayMs, duration, correctionOf]);
    reprepareRef.current = () => { void applyCorrection(); };

    /** 完成页均衡预设：换档立即用当前音色重做两轨（prepareStems 里三段 biquad 是离线渲染的）。 */
    const changeEq = (id: EqPresetId) => {
        useKaraokeTakeStore.getState().setEqId(id);
        setGenerated(false);
        void applyCorrection();
    };

    /** 音色滑杆：拖动时只写会话态，停手 350 ms 后重做一次，避免每个拖动帧都跑离线渲染。 */
    const changeToneTilt = (value: number) => {
        useKaraokeTakeStore.getState().setToneTilt(value);
        setGenerated(false);
        if (toneTimerRef.current) window.clearTimeout(toneTimerRef.current);
        toneTimerRef.current = window.setTimeout(() => {
            toneTimerRef.current = null;
            void applyCorrection();
        }, 350);
    };

    /** 片段重唱：跳到首行前 3 秒，用 rotate(cut=false) 保留其余录音，录到区间末尾自动收尾。 */
    const startRetake = (range: { from: number; to: number }) => {
        if (retaking) return;
        const start = Math.max(0, (lines[range.from]?.startTime ?? 0) - 3);
        const next = lines[range.to + 1];
        const end = Math.min(duration, next ? next.startTime : duration);
        retakeRef.current = { ...range, start, end };
        setRetakeRange(range);
        setRetaking(true);
        // 重唱期间 tick 要照常算分，结束标记靠 retakeRef 判断。
        finishingRef.current = false;
        seekRef.current(start);
        recorderRef.current?.rotate(start, 'retake', false);
        resumeRef.current();
    };

    finishRetakeRef.current = () => {
        const retake = retakeRef.current;
        if (!retake) return;
        retakeRef.current = null;
        finishingRef.current = true;
        pauseRef.current();
        recorderRef.current?.rotate(retake.end, 'retake', false);
        setRetaking(false);
        const take = useKaraokeTakeStore.getState();
        setResult(prev => (prev ? {
            ...prev,
            segments: take.segments,
            bestCombo: take.bestCombo,
            total: totalKaraokeScore(take.segments, take.bestCombo),
        } : prev));
        setGenerated(false);
        // 重唱的那段已覆盖旧人声：重做一次人声轨，预览跟着更新。
        reprepareRef.current();
    };

    /** P3-2：多格式导出。主进程落盘并转码，这里只发 id / 字节 / 格式。 */
    const exportTake = useCallback(async (format: 'wav' | 'flac' | 'mp3' | 'm4a') => {
        if (!result?.wav || exporting) return;
        const bridge = window.electron;
        if (!bridge?.exportKaraokeTake) {
            setExportNote({ kind: 'error', text: t('karaoke.exportDesktopOnly') });
            return;
        }
        setExporting(format);
        setExportNote(null);
        try {
            const id = crypto.randomUUID().replaceAll('-', '');
            const exported = await bridge.exportKaraokeTake({
                id,
                wav: await result.wav.arrayBuffer(),
                format,
            });
            setExportNote({ kind: 'ok', text: exported.filePath });
        } catch (error) {
            console.warn('[Karaoke] 导出失败', error);
            setExportNote({ kind: 'error', text: t('karaoke.exportFailedDetail', { message: errorMessage(error) }) });
        } finally {
            setExporting(null);
        }
    }, [exporting, result?.wav, t]);

    /** P3-2 干声导出：单独写玩家的人声（没混伴奏、没过总线），主进程落 vocal.wav。 */
    const exportVocal = useCallback(async () => {
        if (!stems?.vocal || exporting) return;
        const bridge = window.electron;
        if (!bridge?.exportKaraokeTake) {
            setExportNote({ kind: 'error', text: t('karaoke.exportDesktopOnly') });
            return;
        }
        setExporting('vocal');
        setExportNote(null);
        try {
            const wav = audioBufferToWav(stems.vocal);
            const exported = await bridge.exportKaraokeTake({
                id: crypto.randomUUID().replaceAll('-', ''),
                wav: await wav.arrayBuffer(),
                format: 'wav',
                vocal: true,
            });
            setExportNote({ kind: 'ok', text: exported.filePath });
        } catch (error) {
            console.warn('[Karaoke] 干声导出失败', error);
            setExportNote({ kind: 'error', text: t('karaoke.exportFailedDetail', { message: errorMessage(error) }) });
        } finally {
            setExporting(null);
        }
    }, [exporting, stems, t]);

    /** P3-2：录一条 MV（封面 + 歌名 + 当前句歌词 + 进度），再用视频导出通道写盘成 WebM。 */
    const exportMv = useCallback(async () => {
        if (!result?.wav || mvProgress !== null) return;
        const bridge = window.electron;
        if (!bridge) {
            setExportNote({ kind: 'error', text: t('karaoke.exportDesktopOnly') });
            return;
        }
        setExportNote(null);
        setMvProgress(0);
        try {
            const audioContext = new AudioContext();
            const audio = await audioContext.decodeAudioData((await result.wav.arrayBuffer()).slice(0));
            await audioContext.close();
            const blob = await recordMv({
                audio,
                title: song?.name ?? t('karaoke.mvUntitled'),
                artist: song?.artists.map(artist => artist.name).join(' / ') ?? '',
                lines,
                score: result.total,
                coverUrl,
                onProgress: setMvProgress,
            });
            const chosen = await bridge.chooseVideoExportPath(
                `karaoke-${(song?.name ?? 'take').replace(/[\\/:*?"<>|]/g, '_')}`,
                'webm',
                'WebM Video',
            );
            if (chosen.canceled || !chosen.filePath) return;
            const sessionId = await bridge.openVideoExportFile(chosen.filePath);
            const bytes = new Uint8Array(await blob.arrayBuffer());
            const chunkSize = 2 * 1024 * 1024;
            for (let offset = 0; offset < bytes.length; offset += chunkSize) {
                const chunk = bytes.subarray(offset, Math.min(bytes.length, offset + chunkSize));
                await bridge.appendVideoExportChunk(sessionId, chunk.buffer);
            }
            await bridge.finishVideoExportFile(sessionId);
            setExportNote({ kind: 'ok', text: chosen.filePath });
        } catch (error) {
            console.warn('[Karaoke] MV 录制失败', error);
            setExportNote({ kind: 'error', text: t('karaoke.mvFailed') });
        } finally {
            setMvProgress(null);
        }
    }, [coverUrl, lines, mvProgress, result, song, t]);

    /** 手动微调延迟：写进会话态并挪播放头对齐值，停 350 ms 后按新偏移重做一次两轨（预览跟着变）。 */
    const changeDelay = useCallback((ms: number) => {
        const take = useKaraokeTakeStore.getState();
        take.setDelayMs(ms);
        const applied = take.delayMs;
        setResult(prev => (prev ? { ...prev, delayMs: applied } : prev));
        setGenerated(false);
        if (delayTimerRef.current) window.clearTimeout(delayTimerRef.current);
        delayTimerRef.current = window.setTimeout(() => {
            delayTimerRef.current = null;
            // 走 ref 取最新那一版：直接调闭包里的 applyCorrection 会拿拖动前的 delayMs。
            reprepareRef.current();
        }, 350);
    }, []);

    /**
     * 清掉完成页的预览 URL 和两条轨：重唱、退出都要走这里，避免 object URL 泄漏。
     * 顺手取消失效的手动对齐重做，别在关掉面板后再跑一遍离线渲染。
     */
    const clearMix = () => {
        takeSeqRef.current += 1;
        if (delayTimerRef.current) {
            window.clearTimeout(delayTimerRef.current);
            delayTimerRef.current = null;
        }
        if (toneTimerRef.current) {
            window.clearTimeout(toneTimerRef.current);
            toneTimerRef.current = null;
        }
        if (previewUrlRef.current) URL.revokeObjectURL(previewUrlRef.current);
        previewUrlRef.current = null;
        setStems(null);
        setGenerated(false);
        setAlignNotice(null);
        setExportNote(null);
        setExporting(null);
        setSaveNote(null);
        setSaving(false);
        setVocalGain(1);
        setBackingGain(1);
        setResult(null);
    };

    const restart = () => {
        if (result) clearMix();
        setSaved(false);
        // 预览开着时重唱：先把它关掉，不然那个「暂停」会留在播放器上。
        pickOpenRef.current = false;
        setPickOpen(false);
        cueLineRef.current = null;
        setCue(null);
        // 沿用上一次的 AEC 策略与输入设备：重唱不该把耳返策略悄悄退回默认（默认 AEC 会吞字）。
        // dispose 会停掉 track，所以先读再拆；hook 的 swap effect 因 hasMic 值不变不会替我们纠正。
        const previousAec = recorderRef.current?.micEchoCancellation() ?? true;
        const inputId = useKaraokeMonitorSettingsStore.getState().inputDeviceId;
        recorderRef.current?.dispose();
        const recorder = new KaraokeRecorder();
        recorderRef.current = recorder;
        onSeek(0);
        useKaraokeTakeStore.getState().beginTake(duration);
        // 原唱三态带记忆：上一场（或上一次会话）是开着/智能就还是它。结算时那次临时关闭不写偏好，
        // 所以这里读到的始终是用户自己的选择。
        const guidePref = useKaraokeSettingsStore.getState().guideOn;
        useKaraokeTakeStore.getState().setGuideOn(guidePref);
        useKaraokeTakeStore.getState().setSmartGuideOn(useKaraokeSettingsStore.getState().smartGuide);
        useStemMixerStore.getState().handleSetStemMixerGain(
            'vocals',
            guidePref ? guideGainOfPercent(useKaraokeSettingsStore.getState().guideGainPercent) : 0,
        );
        // 重唱是新的一场：按上次的开关偏好恢复监听（唱完那次临时停不写偏好）。
        useKaraokeTakeStore.getState().setMonitorOn(useKaraokeMonitorSettingsStore.getState().enabled);
        void recorder.start(() => currentTime.get(), previousAec, inputId).then((mic) => {
            setHasMic(mic);
            // 新 recorder 的 track 已就绪，让评分分析器与耳返换绑，别停在已 stop 的旧流上。
            monitor.markRecorderReplaced();
        });
        indexRef.current = -1;
        historyRef.current = [];
        setLineIndex(-1);
        setLive(EMPTY_SCORE);
        setClock(0);
        clockRef.current = -1;
        finishingRef.current = false;
        resumeRef.current();
    };

    /** 跳到某句：先截断人声，从首字前 3 秒续播续录，并给这一句挂上起唱提示。 */
    const jumpToLyric = useCallback((index: number): number => {
        // 先记下跳之前的位置：往回跳要丢掉 cut 之后已经录下的人声。
        const from = readLiveLyricTime();
        // 先让播放头过去，再断段续录：反过来的话新段是从**旧的**播放位置开始录的，
        // 那截声音会被写进 target，每跳一次就偏一次。
        const applied = seekKaraokeToLyric(lines, index, onSeek);
        recorderRef.current?.rotate(applied, 'seek', applied < from - 0.05);
        // rotate 在正常录制时已经开了新段；预览暂停中由这一句开。
        recorderRef.current?.resume(applied);
        indexRef.current = index;
        historyRef.current = [];
        setLineIndex(index);
        setLive(EMPTY_SCORE);
        cueLineRef.current = index;
        return applied;
    }, [lines, onSeek]);

    /**
     * 打开预览：暂停播放与录音，选中行从当前唱到的地方起。
     * 这一档滚轮只用来进入预览，不移动选中行 —— 否则一滚就偏开了正在唱的位置。
     */
    const openPick = useCallback((index: number) => {
        if (pickOpenRef.current) return;
        pickOpenRef.current = true;
        pickWasPlayingRef.current = usePlaybackStore.getState().playerState === PlayerState.PLAYING;
        pickPauseAtRef.current = readLiveLyricTime();
        recorderRef.current?.pause();
        pauseRef.current();
        setPickIndex(Math.max(0, Math.min(lines.length - 1, index)));
        setPickOpen(true);
    }, [lines.length]);

    /** 确认：从选中句前 3 秒继续唱，录音从那里续。 */
    const confirmPick = useCallback(() => {
        const index = pickIndex;
        pickOpenRef.current = false;
        setPickOpen(false);
        if (index < 0 || !lines[index]) return;
        jumpToLyric(index);
        resumeRef.current();
    }, [jumpToLyric, lines, pickIndex]);

    /** 取消：回到进入预览前的位置继续，不截断录音。 */
    const cancelPick = useCallback(() => {
        pickOpenRef.current = false;
        setPickOpen(false);
        recorderRef.current?.resume(pickPauseAtRef.current);
        if (pickWasPlayingRef.current) resumeRef.current();
    }, []);

    // 预览打开时键盘归它：Esc 取消、Enter 从选中句继续。
    // capture 是为了先于播放器那套全局快捷键拿到 Escape / Enter。
    useEffect(() => {
        if (!pickOpen) return undefined;
        const onKeyDown = (event: KeyboardEvent) => {
            if (event.key === 'Escape') {
                event.preventDefault();
                event.stopImmediatePropagation();
                cancelPick();
            } else if (event.key === 'Enter') {
                event.preventDefault();
                event.stopImmediatePropagation();
                confirmPick();
            }
        };
        window.addEventListener('keydown', onKeyDown, { capture: true });
        return () => window.removeEventListener('keydown', onKeyDown, { capture: true });
    }, [pickOpen, cancelPick, confirmPick]);

    // 滚轮：第一次滚动打开预览并暂停；之后只移动选中行，44 px 一档。
    // 真正跳转要按选中行右侧的播放键（或 Enter）。原生非 passive 监听才能 preventDefault。
    useEffect(() => {
        const band = bandRef.current;
        if (!band) return undefined;
        const onWheel = (event: WheelEvent) => {
            event.preventDefault();
            const delta = event.deltaMode === 1 ? event.deltaY * 16 : event.deltaY;
            wheelRef.current += delta;
            const steps = Math.trunc(wheelRef.current / 44);
            if (!pickOpenRef.current) {
                if (steps === 0) return;
                wheelRef.current = 0;
                openPick(lyricIndexAt(lines, readLiveLyricTime()) + Math.sign(steps));
                return;
            }
            if (steps === 0) return;
            wheelRef.current -= steps * 44;
            setPickIndex(index => Math.max(0, Math.min(lines.length - 1, index + steps)));
        };
        band.addEventListener('wheel', onWheel, { passive: false });
        return () => band.removeEventListener('wheel', onWheel);
    }, [lines, openPick]);

    // K 歌里的推子（原唱开关、伴奏、人声）只改内存、不写存储：会话结束时整份还原，
    // 半路关窗也不会把「伴奏 + 人声 0」留在用户自己的设置里。
    //
    // 原唱只有一个入口：三态开关「原唱开 → 智能伴唱 → 原唱关」。
    // 开与智能互斥 —— 智能伴唱本来就要独占推子（跑调才渐入），所以选智能就先把原唱关掉；
    // 这样调音台里的那个「智能伴唱」开关也不再和功能栏打架。
    type GuideMode = 'on' | 'smart' | 'off';
    const guideMode: GuideMode = guideOn ? 'on' : (smartGuideOn ? 'smart' : 'off');

    const applyGuideMode = (mode: GuideMode) => {
        const take = useKaraokeTakeStore.getState();
        const settings = useKaraokeSettingsStore.getState();
        take.setGuideOn(mode === 'on');
        take.setSmartGuideOn(mode === 'smart');
        // 记住这次的选择：下次进 K 歌 / 重唱按它恢复（结算时那次临时关闭不经过这里，不写偏好）。
        settings.setGuideOn(mode === 'on');
        settings.setSmartGuide(mode === 'smart');
        useStemMixerStore.getState().handleSetStemMixerGain(
            'vocals',
            mode === 'on' ? guideGainOfPercent(settings.guideGainPercent) : 0,
        );
        // 换模式就是交还推子：策略状态归零，别让上一档的目标增益跟着带过来。
        smartGuideRef.current = initialSmartGuideState;
        smartTargetRef.current = 0;
        setGuideFade(0);
    };

    const cycleGuideMode = () => {
        const next: GuideMode = guideMode === 'on' ? 'smart' : guideMode === 'smart' ? 'off' : 'on';
        applyGuideMode(next);
    };

    /** P2-5：调音台里的智能伴唱开关。开着原唱时打开智能 = 切成智能档（两档互斥）。 */
    const toggleSmartGuide = () => {
        const take = useKaraokeTakeStore.getState();
        applyGuideMode(take.smartGuideOn ? (take.guideOn ? 'on' : 'off') : 'smart');
    };

    /** P2-6：切换音效 preset。链在准备阶段渲染，所以换档要重做一次两条轨（只重渲染，不重新解码）。 */
    const changePreset = useCallback(async (id: VocalPresetId) => {
        useKaraokeTakeStore.getState().setPresetId(id);
        useKaraokeSettingsStore.getState().setPreset(id);
        setGenerated(false);
        if (!stems) return;
        setRendering(true);
        try {
            const take = useKaraokeTakeStore.getState();
            const prepared = await recorderRef.current?.prepareStems(
                result?.songDurationSec ?? duration,
                result?.delayMs ?? 0,
                take.denoiseMode,
                take.alignOffsets,
                id,
                correctionOf(),
                take.denoiseStrength,
                currentTone(),
            );
            if (prepared) setStems(prepared);
        } catch (error) {
            console.warn('[Karaoke] 切换音效 preset 失败', error);
        } finally {
            setRendering(false);
        }
    }, [correctionOf, duration, result?.delayMs, result?.songDurationSec, stems]);

    /** 调音台里改「开启时音量」：原唱正开着就立即生效，关着只记下这个值。 */
    const changeGuideGain = (percent: number) => {
        useKaraokeSettingsStore.getState().setGuideGainPercent(percent);
        if (!useKaraokeTakeStore.getState().guideOn) return;
        useStemMixerStore.getState().handleSetStemMixerGain('vocals', guideGainOfPercent(percent));
    };

    const changeBand = (value: number) => {
        const mixer = useStemMixerStore.getState();
        (['drums', 'bass', 'other'] as const).forEach(stem => mixer.handleSetStemMixerGain(stem, value * 2));
    };

    /**
     * 保存到 K 歌作品，返回是否已有可用的落盘结果（之前存过也算）。
     * 「完成」也走这里：用户按完成就是要把这版收下，不能悄悄退出却什么都没存。
     */
    const saveTake = useCallback(async (): Promise<boolean> => {
        if (saved) return true;
        if (!result?.wav) return false;
        const bridge = window.electron;
        if (!bridge?.saveKaraokeTake) {
            setSaveNote({ kind: 'error', text: t('karaoke.exportDesktopOnly') });
            return false;
        }
        const id = crypto.randomUUID().replaceAll('-', '');
        setSaving(true);
        setSaveNote(null);
        try {
            await bridge.saveKaraokeTake({
                id,
                wav: await result.wav.arrayBuffer(),
                meta: {
                    id,
                    song: song?.name ?? null,
                    artist: song?.artists?.map(artist => artist.name).join(' / ') ?? '',
                    durationMs: Math.round(result.durationSec * 1000),
                    total: result.total,
                    bestCombo: result.bestCombo,
                    delayMs,
                    segments: result.segments,
                    createdAt: new Date().toISOString(),
                },
            });
            setSaved(true);
            setSaveNote({ kind: 'ok', text: t('karaoke.saved') });
            return true;
        } catch (error) {
            console.warn('[Karaoke] saving the take failed', error);
            setSaveNote({ kind: 'error', text: t('karaoke.saveFailed', { message: errorMessage(error) }) });
            return false;
        } finally {
            setSaving(false);
        }
    }, [delayMs, result, saved, song, t]);

    /**
     * 退出 K 歌。`resumePlayback` 只给结算流程用：唱完这一场，播放头该回到进 K 歌前听的位置。
     * 中途退场（头部退出、底栏麦克风）不带它 —— 把唱到一半的人拽回进门前的地方是丢了他的进度。
     */
    const exit = (options?: { resumePlayback?: boolean }) => {
        // 预览暂停中退出：先把播放还回去，否则侧窗没了、歌也停着。
        if (pickOpenRef.current) cancelPick();
        useKaraokeStore.getState().exitKaraoke(options);
    };

    /** 结算流程结束（× 与「完成」）：关掉结算卡、退出 K 歌，并把播放头放回进 K 歌前的位置。 */
    const closeResultAndExit = () => {
        if (result) clearMix();
        exit({ resumePlayback: true });
    };

    /**
     * 「完成」：先把这版成品收进 K 歌作品，存成功才退出。
     * 保存失败就留在导出页并显示原因——静默退出会让用户以为作品已经在作品页里。
     */
    const finishAndExit = async () => {
        if (saving) return;
        if (result?.wav && !saved) {
            const ok = await saveTake();
            if (!ok) return;
        }
        closeResultAndExit();
    };
    const currentLine = lineIndex >= 0 ? lines[lineIndex] : undefined;
    // 歌词带显示前两行 + 当前行 + 后三行：只给一行上下文时，长间奏/换段之后很容易不知道唱到哪。
    const prevLines = [lineIndex - 2, lineIndex - 1]
        .filter(index => index >= 0 && index < lines.length)
        .map(index => lines[index]);
    const nextLines = [lineIndex + 1, lineIndex + 2, lineIndex + 3]
        .filter(index => index >= 0 && index < lines.length)
        .map(index => lines[index]);
    // 大字给本曲总分（已完成段落 + 当前段的实时分），本段分数退到右边小字。
    const currentScore = live.sung > 0 ? live.score : 0;
    const scoredCount = segments.length + (live.sung > 0 ? 1 : 0);
    const overallScore = scoredCount > 0
        ? (segments.reduce((sum, item) => sum + item.score, 0) + currentScore) / scoredCount
        : 0;
    const segmentScore = live.sung > 0 ? live.score : (segments.at(-1)?.score ?? 0);
    const grade = overallScore > 0 ? gradeOf(overallScore) : null;
    // 段落编号：sectionStarts 是每段首句的行号，数当前句之前有几个就是第几段（没分轨时没有段落信息）。
    const sectionTotal = sectionStarts.length;
    const sectionNo = sectionTotal > 0
        ? Math.max(1, sectionStarts.filter(start => start <= lineIndex).length)
        : 0;
    const progressPercent = duration > 0 ? Math.min(100, (clock / duration) * 100) : 0;
    const gains = useStemMixerStore.getState().stemMixerGains;
    const bandValue = (gains[0] + gains[1] + gains[2]) / 6;
    // 不在播放页时侧窗一律按收起画：切页的那一帧 effect 还没跑，也不该闪出来。
    const stageView = currentView === 'player' ? view : 'collapsed';

    return (
        <>
            <aside
                className={`kstage-root ${isDaylight ? 'kstage-day' : ''} ${stageView === 'slim' ? 'kstage-slim' : ''} ${stageView === 'collapsed' ? 'kstage-collapsed' : ''}`}
                onPointerEnter={() => {
                    if (slimTimerRef.current) clearTimeout(slimTimerRef.current);
                    if (useKaraokeStageStore.getState().view === 'slim') setView('expanded');
                }}
                onPointerLeave={() => {
                    if (pinned || drawer) return;
                    if (useKaraokeStageStore.getState().view !== 'expanded') return;
                    if (slimTimerRef.current) clearTimeout(slimTimerRef.current);
                    slimTimerRef.current = setTimeout(() => setView('slim'), 900);
                }}
            >
                <header className="kstage-head">
                    {coverUrl ? <img className="kstage-cover" src={coverUrl} alt="" /> : <span className="kstage-cover" />}
                    <div className="kstage-meta">
                        <div className="kstage-title">{song?.name ?? t('ui.noTrack')}</div>
                        <div className="kstage-sub">
                            {song?.artists.map(artist => artist.name).join(' / ') ?? ''} · {t('karaoke.wordAligned')}
                        </div>
                    </div>
                    {hasMic && inputHealth.level !== 'ok' && (
                        <span
                            className={`kstage-mic-health ${inputHealth.level}`}
                            title={`${t(`karaoke.inputHealth_${inputHealth.level}`)} · RMS ${(20 * Math.log10(Math.max(1e-9, inputHealth.health.rms))).toFixed(0)} dBFS`}
                        >
                            {inputHealth.level === 'clipping' ? <AlertTriangle size={12} />
                                : inputHealth.level === 'quiet' ? <VolumeX size={12} />
                                    : <Mic2 size={12} />}
                            {t(`karaoke.inputHealth_${inputHealth.level}`)}
                        </span>
                    )}
                    <span className="kstage-live"><i />{t('karaoke.singing')}</span>
                    <button className={`kstage-icon ${pinned ? 'on' : ''}`} onClick={togglePinned} title={t('karaoke.pin')}>
                        <Pin size={13} />
                    </button>
                    <button className="kstage-collapse" onClick={() => setView('collapsed')} title={t('karaoke.collapse')}>
                        <ChevronRight size={13} />
                    </button>
                </header>

                {/* 第二行：升降调快捷、当前段落、原唱档位状态、退出（退出不再挤在头部） */}
                <div className="kstage-pills">
                    <div className="kstage-keypill">
                        <span>{t('karaoke.keyShort')}</span>
                        <button onClick={() => useKaraokeTakeStore.getState().setKey(key - 1)} title={t('karaoke.key')}>−</button>
                        <b>{key > 0 ? `+${key}` : key}</b>
                        <button onClick={() => useKaraokeTakeStore.getState().setKey(key + 1)} title={t('karaoke.key')}>+</button>
                    </div>
                    {sectionTotal > 0 && (
                        <span className="kstage-info">
                            {t('karaoke.section')} <b>{sectionNo}/{sectionTotal}</b>
                        </span>
                    )}
                    <span className="kstage-info">
                        {t('karaoke.original')}
                        {' '}
                        <b>
                            {guideMode === 'smart'
                                ? t('karaoke.smartGuide')
                                : guideMode === 'on' ? t('karaoke.on') : t('karaoke.off')}
                        </b>
                    </span>
                    <button className="kstage-exit" onClick={() => exit()}>{t('karaoke.exit')}</button>
                </div>

                <div className="kstage-score">
                    <div>
                        <div className="kstage-score-label">
                            {t('karaoke.totalScore')}
                            <span className="rec">{t('karaoke.rec')}</span>
                            {monitor.listening && <span className="rec mon">{t('karaoke.monitoring')}</span>}
                        </div>
                        <div className="kstage-num">{overallScore.toFixed(1)}</div>
                    </div>
                    <div className="kstage-side">
                        <div className="kstage-cur-score">
                            <b>{segmentScore.toFixed(1)}</b><span>{t('karaoke.thisSegment')}</span>
                        </div>
                        <div className="kstage-combo"><b>{combo}</b><span>{t('karaoke.combo')}</span></div>
                        <div className="kstage-grade" style={grade ? { color: GRADE_CLASS[grade] } : undefined}>{grade ?? '–'}</div>
                    </div>
                    {segmentPop && (
                        <span
                            key={segmentPop.seq}
                            className="kstage-pop"
                            style={{
                                color: segmentPop.score >= 80
                                    ? 'var(--ks-mint)'
                                    : segmentPop.score >= 60 ? 'var(--ks-amber)' : '#e08b84',
                            }}
                            onAnimationEnd={() => setSegmentPop(null)}
                        >+{Math.round(segmentPop.score)}</span>
                    )}
                </div>

                <div className="kstage-meters">
                    {([
                        [t('karaoke.pitch'), live.pitch, accent],
                        [t('karaoke.rhythm'), live.rhythm, '#6fe3bd'],
                        [t('karaoke.completeness'), live.completeness, '#ffc46b'],
                    ] as const).map(([label, value, color]) => (
                        <div key={label}>
                            <div className="kstage-meter-top"><span>{label}</span><b>{Math.round(value * 100)}%</b></div>
                            <div className="kstage-meter-track"><div className="kstage-meter-fill" style={{ width: `${value * 100}%`, background: color }} /></div>
                        </div>
                    ))}
                </div>

                <div className="kstage-progress">
                    <span>{mmss(clock)}</span>
                    <span className="bar"><i style={{ width: `${progressPercent.toFixed(1)}%` }} /></span>
                    <span>{mmss(duration)}</span>
                </div>

                <div className="kstage-pitch">
                    <div className="kstage-legend">
                        <span>{hasMic ? t('karaoke.pitchLive') : t('karaoke.micOff')}</span>
                        <span>
                            {vocalGuide
                                ? t('karaoke.guideFromVocal')
                                : guidePhase === 'unavailable'
                                    ? t('karaoke.guideUnavailable')
                                    : `${t('karaoke.guideLoading')} ${Math.round(guideProgress * 100)}%`}
                        </span>
                    </div>
                    {guideFade > 0 && (
                        <span className="kstage-guide-fade">{t('karaoke.guideFading', { percent: guideFade })}</span>
                    )}
                    <canvas ref={canvasRef} className="kstage-canvas" />
                </div>

                <div className={`kstage-band ${pickOpen ? 'pick-open' : ''}`} ref={bandRef}>
                    {prevLines.map((line, index) => (
                        <div
                            key={`prev-${index}`}
                            className={`kstage-line ${index === prevLines.length - 1 ? 'kstage-prev' : 'kstage-prev2'}`}
                        >{line.fullText}</div>
                    ))}
                    {cue && (
                        <div className="kstage-cue">
                            <b>{cue.secondsLeft}</b>
                            <span>{t('karaoke.cueEnter')}</span>
                        </div>
                    )}
                    {currentLine ? (
                        <KaraokeWords line={currentLine} refs={charRefs} accent={accent} />
                    ) : (
                        <div className="kstage-line kstage-cur" style={{ fontSize: 13, opacity: 0.5 }}>{t('karaoke.intro')}</div>
                    )}
                    {nextLines.map((line, index) => (
                        <div
                            key={`next-${index}`}
                            className={`kstage-line ${index === 0 ? 'kstage-next' : index === 1 ? 'kstage-next2' : 'kstage-next3'}`}
                        >{line.fullText}</div>
                    ))}
                    {pickOpen && (
                        <LyricPicker
                            lines={lines}
                            index={pickIndex}
                            onPick={setPickIndex}
                            onConfirm={confirmPick}
                        />
                    )}
                </div>

                {/* 功能栏两行：上行开抽屉/切档，下行「重唱 + 完成本曲」，完成是这一场的收尾动作，得是主按钮。 */}
                <div className="kstage-fn">
                    <div className={`kstage-fn-row top${mvPanelAvailable ? '' : ' no-mv'}`}>
                        <button
                            className={guideMode !== 'off' ? 'on' : ''}
                            data-mode={guideMode}
                            onClick={cycleGuideMode}
                            title={t('karaoke.guideTriHint')}
                        >
                            {guideMode === 'smart' ? <Sparkles size={16} /> : <Mic2 size={16} />}
                            <span>
                                {guideMode === 'smart'
                                    ? t('karaoke.smartGuide')
                                    : `${t('karaoke.original')}${guideMode === 'on' ? t('karaoke.on') : t('karaoke.off')}`}
                            </span>
                        </button>
                        <button className={drawer === 'mixer' ? 'on' : ''} onClick={() => setDrawer('mixer')} title={t('karaoke.mixerTitle')}>
                            <SlidersHorizontal size={16} /><span>{t('karaoke.mixer')}</span>
                        </button>
                        <button className={drawer === 'monitor' ? 'on' : ''} onClick={() => setDrawer('monitor')} title={t('karaoke.monitorTitle')}>
                            <Headphones size={16} /><span>{t('karaoke.monitor')}</span>
                        </button>
                        {mvPanelAvailable && (
                            <button className={drawer === 'mv' ? 'on' : ''} onClick={() => setDrawer('mv')} title={t('karaoke.mvConfigTitle')}>
                                <Film size={16} /><span>{t('karaoke.mvConfig')}</span>
                            </button>
                        )}
                    </div>
                    <div className="kstage-fn-row act">
                        <button onClick={restart}><RotateCcw size={16} /><span>{t('karaoke.again')}</span></button>
                        <button className="done" onClick={() => void finishTake()}><Check size={16} /><span>{t('karaoke.finish')}</span></button>
                    </div>
                </div>

                {drawer === 'mv' && <MvBackgroundPanel />}

                {drawer === 'monitor' && <MonitorDrawer monitor={monitor} isDaylight={isDaylight} />}

                {drawer === 'mixer' && (
                    <div className="kstage-drawer">
                        <div className="kstage-drawer-head"><span>{t('karaoke.mixer')}</span><span>{t('karaoke.mixerHint')}</span></div>
                        <div className="kstage-row" style={{ gap: 10 }}>
                            <span>{t('karaoke.accompaniment')}</span>
                            <input className="kstage-slider" type="range" min="0" max="100" value={Math.round(bandValue * 100)} onChange={e => changeBand(Number(e.target.value) / 100)} />
                            <b style={{ width: 26, textAlign: 'right' }}>{Math.round(bandValue * 100)}</b>
                        </div>
                        <div className="kstage-row" style={{ gap: 10, marginTop: 9 }}>
                            <span>{t('karaoke.original')}</span>
                            <input className="kstage-slider" type="range" min="0" max="100" value={Math.round(gains[3] * 50)} onChange={e => {
                                // 只改内存，和上面几个推子一样：退出时还原成用户自己的调音台。
                                const gain = Number(e.target.value) / 50;
                                useStemMixerStore.getState().handleSetStemMixerGain('vocals', gain);
                                // 拖推子就是手动接管：>0 记成「原唱开」，拖到 0 记成「关」，智能让路。
                                // 只改会话态、不写偏好 —— 功能栏那个三态开关才代表用户下次还要什么。
                                useKaraokeTakeStore.getState().setGuideOn(gain > 0.001);
                                useKaraokeTakeStore.getState().setSmartGuideOn(false);
                                smartGuideRef.current = initialSmartGuideState;
                                smartTargetRef.current = 0;
                            }} />
                            <b style={{ width: 26, textAlign: 'right' }}>{Math.round(gains[3] * 50)}</b>
                        </div>
                        <div className="kstage-row" style={{ gap: 10, marginTop: 9 }} title={t('karaoke.guideGainHint')}>
                            <span>{t('karaoke.guideGain')}</span>
                            <input className="kstage-slider" type="range" min="0" max="100" value={guideGainPercent} onChange={e => changeGuideGain(Number(e.target.value))} />
                            <b style={{ width: 26, textAlign: 'right' }}>{guideGainPercent}</b>
                        </div>
                        <div className="kstage-row" style={{ gap: 10, marginTop: 9 }} title={t('karaoke.smartGuideHint')}>
                            <span>{t('karaoke.smartGuide')}</span>
                            <div className="kstage-seg">
                                <button className={smartGuideOn ? 'on' : ''} onClick={toggleSmartGuide}>
                                    {smartGuideOn ? t('karaoke.on') : t('karaoke.off')}
                                </button>
                            </div>
                            <b style={{ width: 26, textAlign: 'right' }}>{smartGuideOn ? 'A' : '–'}</b>
                        </div>
                        <div className="kstage-drawer-line">
                            <div className="kstage-row">
                                <span>{t('karaoke.key')}</span>
                                <div className="kstage-stepper">
                                    <button onClick={() => useKaraokeTakeStore.getState().setKey(key - 1)}>−</button>
                                    <b>{key > 0 ? `+${key}` : key}</b>
                                    <button onClick={() => useKaraokeTakeStore.getState().setKey(key + 1)}>+</button>
                                </div>
                            </div>
                            <div className="kstage-seg">
                                {(['off', 'studio', 'hall'] as const).map(mode => (
                                    <button key={mode} className={reverb === mode ? 'on' : ''} onClick={() => useKaraokeTakeStore.getState().setReverb(mode)}>
                                        {t(`karaoke.reverb_${mode}`)}
                                    </button>
                                ))}
                            </div>
                        </div>
                    </div>
                )}
            </aside>

            {currentView === 'player' && (
                <>
                    <div
                        className={`kstage-sliver ${view === 'collapsed' ? 'on' : ''}`}
                        onPointerEnter={() => setView('expanded')}
                    />
                    <div className={`kstage-catcher ${view === 'slim' ? 'on' : ''}`} onPointerEnter={() => setView('expanded')} />
                </>
            )}

            {result && (
                <FinishPanel
                    songName={song?.name ?? ''}
                    artistName={song?.artists.map(artist => artist.name).join(' / ') ?? ''}
                    durationSec={result.durationSec}
                    songDurationSec={result.songDurationSec}
                    clipStartSec={stems?.clipStartSec ?? 0}
                    total={result.total}
                    bestCombo={result.bestCombo}
                    segments={result.segments}
                    lines={lines}
                    accent={accent}
                    previewSrc={result.url ?? null}
                    rendering={rendering}
                    excludedLines={excludedLines}
                    onToggleRepair={toggleRepairLine}
                    correctStrength={pitchCorrect}
                    onCorrectStrength={value => useKaraokeSettingsStore.getState().setPitchCorrect(value)}
                    onApplyCorrect={() => { void applyCorrection(); }}
                    guideMode={guideMode}
                    onCycleGuide={cycleGuideMode}
                    denoiseMode={denoiseMode}
                    onDenoise={(mode, strength) => {
                        useKaraokeTakeStore.getState().setDenoiseStrength(strength);
                        void setDenoise(mode);
                    }}
                    denoiseStrength={useKaraokeTakeStore.getState().denoiseStrength}
                    presetId={presetId}
                    onPreset={id => { void changePreset(id); }}
                    eqId={eqId}
                    onEq={changeEq}
                    toneTilt={toneTilt}
                    onToneTilt={changeToneTilt}
                    vocalGain={vocalGain}
                    backingGain={backingGain}
                    onVocalGain={setVocalGain}
                    onBackingGain={setBackingGain}
                    delayMs={result.delayMs ?? 0}
                    onDelay={changeDelay}
                    retakeRange={retakeRange}
                    onRetakeRange={setRetakeRange}
                    onStartRetake={startRetake}
                    retaking={retaking}
                    onClose={closeResultAndExit}
                    onRestart={restart}
                    onSave={() => { void saveTake(); }}
                    saving={saving}
                    saved={saved}
                    saveNote={saveNote?.kind === 'error' ? saveNote.text : null}
                    onExport={format => { void exportTake(format); }}
                    onExportVocal={() => { void exportVocal(); }}
                    onExportMv={() => { void exportMv(); }}
                    exporting={exporting}
                    mvProgress={mvProgress ?? 0}
                    exportNote={exportNote?.kind === 'error' ? exportNote.text : exportNote?.text ?? null}
                    hasVocal={Boolean(stems)}
                />
            )}
        </>
    );
};


export default KaraokeStage;
