// src/karaoke/smartGuide.ts
// 智能伴唱的策略：跑调或该唱却没声时让原唱渐入，回准后再渐出。
// 纯状态机（不碰 store、不碰时钟），由 100 ms 的评分 tick 喂时间戳，node 里直接测。
// 滞回 + 最短保持是为了不泵动：一次跑调不该让原唱一顿一顿地闪。

export type SmartGuideStage = 'idle' | 'engaging' | 'holding' | 'releasing';

export type SmartGuideState = {
    stage: SmartGuideStage;
    /** 进入当前阶段的时间（毫秒）。 */
    since: number;
    /** 当前目标增益（0…1，实际写进调音台时再乘用户偏好）。 */
    target: number;
};

export type SmartGuideInput = {
    now: number;
    /** 相对目标音的偏差（音分）；没有目标音或没发声时为 null。 */
    centsDev: number | null;
    /** 这一帧到底有没有唱（clarity 门限之上）。 */
    voiced: boolean;
    /** 此刻歌词上有没有该唱的音。 */
    noteActive: boolean;
    /** 用户手动动了原唱推子：策略让路，不再抢增益。 */
    manualOverride: boolean;
};

/** 超过这个音分算跑调（比评分里的 50 音分宽松一点，避免正常颤音触发）。 */
const OFF_PITCH_CENTS = 60;
/** 回准的门槛要低于触发门槛：滞回带。 */
const ON_PITCH_CENTS = 40;
/** 连续跑调/漏唱这么久才渐入。 */
const ENGAGE_MS = 300;
/** 回准/该段结束后这么久才渐出。 */
const RELEASE_MS = 500;
/** 渐入之后至少保持这么久，避免刚亮就灭。 */
const MIN_HOLD_MS = 800;

export const initialSmartGuideState: SmartGuideState = { stage: 'idle', since: 0, target: 0 };

const isOffPitch = (input: SmartGuideInput): boolean => (
    input.noteActive && (
        (input.voiced && input.centsDev !== null && Math.abs(input.centsDev) > OFF_PITCH_CENTS)
        // 该唱却没声：和跑调一样算「需要原唱」。
        || !input.voiced
    )
);

const isOnPitch = (input: SmartGuideInput): boolean => (
    input.voiced && input.centsDev !== null && Math.abs(input.centsDev) <= ON_PITCH_CENTS
);

/**
 * 一步决策。返回新的状态与目标增益（0 或「该渐入」）。`target` 只在离散变化时有意义，
 * 调用方据此决定要不要写调音台（写一次就够，worklet 自己平滑）。
 */
export const nextGuideGain = (
    state: SmartGuideState,
    input: SmartGuideInput,
): { state: SmartGuideState; target: number } => {
    // 手动推子优先：策略退场，但不清空「已渐入」的记忆——用户松手后还能接着判断。
    if (input.manualOverride) {
        if (state.stage === 'idle' && state.target === 0) return { state, target: 0 };
        return { state: { stage: 'idle', since: input.now, target: 0 }, target: 0 };
    }

    const off = isOffPitch(input);
    const on = isOnPitch(input);
    const elapsed = input.now - state.since;

    switch (state.stage) {
        case 'idle':
            if (!off) return { state, target: 0 };
            // 刚开始跑调：先记下起点，满 ENGAGE_MS 才真的渐入。
            return {
                state: { stage: 'engaging', since: input.now, target: 0 },
                target: 0,
            };
        case 'engaging':
            if (!off) return { state: initialSmartGuideStateWith(input.now), target: 0 };
            if (elapsed < ENGAGE_MS) return { state, target: 0 };
            return { state: { stage: 'holding', since: input.now, target: 1 }, target: 1 };
        case 'holding':
        case 'releasing': {
            // 还在跑调/漏唱：继续渐入（从 releasing 拉回来）。
            if (off && !on) {
                return state.stage === 'holding'
                    ? { state, target: state.target > 0 ? 1 : 0 }
                    : { state: { stage: 'holding', since: input.now, target: 1 }, target: 1 };
            }
            if (!on) {
                // 这一段歌词结束了、也没在跑调：安静地渐出，不必等 RELEASE_MS。
                if (input.noteActive) return { state, target: state.target };
                return { state: { stage: 'releasing', since: input.now, target: 1 }, target: 1 };
            }
            if (state.stage === 'holding' && elapsed < MIN_HOLD_MS) return { state, target: 1 };
            if (state.stage === 'holding') {
                return { state: { stage: 'releasing', since: input.now, target: 1 }, target: 1 };
            }
            if (elapsed < RELEASE_MS) return { state, target: 1 };
            return { state: { stage: 'idle', since: input.now, target: 0 }, target: 0 };
        }
        default:
            return { state, target: 0 };
    }
};

const initialSmartGuideStateWith = (now: number): SmartGuideState => ({ stage: 'idle', since: now, target: 0 });

/** 目标增益 → 写进调音台的人声增益（用户偏好只在渐入时生效）。 */
export const guideGainOfTarget = (target: number, userGain: number): number => (
    target <= 0 ? 0 : Math.max(0, Math.min(2, userGain))
);
