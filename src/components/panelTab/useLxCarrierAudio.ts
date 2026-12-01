import { useEffect, useRef, useState } from 'react';
import type { AudioQualityPreference } from '../../types/onlineMusic';

// src/components/panelTab/useLxCarrierAudio.ts
// 音质页专用：读洛雪模组「当前这首歌实际是从哪个脚本、按哪一档出声的」。
// 渲染层不碰脚本原文，只经 folia-mods:rpc 拿 main 入口的公开状态。

/**
 * 洛雪载体能出的四档（宿主口径，由 client 的 audioQualityLevels 声明）。
 *
 * 这是音源的**能力**，不是某一首歌的实测结果：音质页的档位列表就照这份来，跟别家音源的
 * 「它声明分辨哪几档」同一条规矩。以前按每首歌实测出来的档位画列表，列表就只能等后台补档
 * 异步长出来——切一次档、换一次歌，读到一张还没补完的表，下拉就缩成一档再慢慢长回去。
 * 一首歌实际只能出哪一档，由 main 侧退档决定，落在下面的 `quality`（真实出声的那档）上。
 */
export const LX_QUALITY_LEVELS: readonly AudioQualityPreference[] = ['standard', 'high', 'lossless', 'hires'];

export interface LxCarrierAudio {
    /** 实际出地址的脚本名（可能为空：脚本已被移除）。 */
    scriptName: string;
    /**
     * 实际出声的档位（宿主口径）；`null` 表示「这一首还没从洛雪取过地址」，说不准。
     * 用户选的档这首歌出不了时，这里是退到的那一档。
     */
    quality: AudioQualityPreference | null;
    /** 这份记录对应的平台键。 */
    platform: string;
}

type RpcEnvelope<T> = { ok: true; result: { ok: true; data: T } } | { ok: true; result: { ok: false; code: string; message: string } } | { ok: false; error?: string };

interface LxAudioRecord {
    scriptId: string;
    scriptName: string;
    platform: string;
    quality: string;
    /** 这首歌的原生 id。 */
    nativeId?: string;
}

interface LxPublicState {
    lastAudio: LxAudioRecord | null;
    /** 最近几首各自最后一次出地址的结果（最近用的排前面）。预取会把 lastAudio 换成下一首，靠它挑回本歌。 */
    recentAudio?: LxAudioRecord[];
    scripts: Array<{ id: string; name: string; sources: Record<string, { actions: string[]; qualities: string[] }> }>;
}

// 宿主音质从低到高的顺序，用来校验 main 给的档位是不是认得的值。
const AUDIO_QUALITY_ORDER: AudioQualityPreference[] = ['standard', 'high', 'ultra', 'lossless', 'hires'];

// 洛雪档 → 宿主档。main 侧的实测能力表和脚本声明都用洛雪档，旧数据可能还是洛雪档，这里统一换算。
const LX_TO_HOST: Record<string, AudioQualityPreference> = {
    '128k': 'standard',
    '320k': 'high',
    flac: 'lossless',
    flac24bit: 'hires',
};

export const lxQualityToHost = (value: string): AudioQualityPreference | null => LX_TO_HOST[value] ?? null;

/** 记录和载体 id 是不是同一首歌：id 可能是 `kg:xxx`，也可能只有原生 id。 */
const recordMatchesId = (record: LxAudioRecord, id: string): boolean => {
    if (!id) return false;
    if (record.nativeId && (id === record.nativeId || id.endsWith(`:${record.nativeId}`))) return true;
    return id === `${record.platform}:${record.nativeId ?? ''}`;
};

const readState = async (): Promise<LxPublicState | null> => {
    if (!window.electron?.mods) return null;
    const envelope = await window.electron.mods.invokeModRpc('lxmusic', 'state', []) as RpcEnvelope<LxPublicState>;
    if (!envelope.ok || !envelope.result.ok) return null;
    return envelope.result.data;
};

/**
 * 让 main 把指定这首歌的全部档位实调一遍（预热）。只为把切档的等待提前用掉，界面列表不依赖它。
 * 一定要带 id：预取会把「最近一次」换成下一首，不带 id 可能测到别人的歌。
 */
const warmUpQualities = async (carrierId: string): Promise<void> => {
    if (!window.electron?.mods) return;
    await window.electron.mods.invokeModRpc('lxmusic', 'measureAudioQualities', [carrierId]);
};

/**
 * 从模组公开状态算出音质页要显示的东西。抽成纯函数便于单测。
 *
 * `carrierId` 是当前这首的载体 id：main 按它去找「这首」的记录。找不到（还没从洛雪取过地址，
 * 或者记录已被淘汰）就答「不知道」——不能拿上一首/预取那首的档位冒充。
 * 档位列表不在这里：它是音源的固定能力（LX_QUALITY_LEVELS），不随一首歌的实测结果变。
 */
export const deriveLxCarrierAudio = (state: LxPublicState | null, carrierId = ''): LxCarrierAudio | null => {
    if (!state) return null;
    const records = state.recentAudio?.length ? state.recentAudio : (state.lastAudio ? [state.lastAudio] : []);
    if (records.length === 0) return null;
    const picked = carrierId
        ? records.find(record => recordMatchesId(record, carrierId)) ?? null
        : records[0];
    if (!picked) return null;
    // main 侧已经用 LX_TO_QUALITY 转成宿主档；洛雪档只作旧数据兼容兜底。
    const quality: AudioQualityPreference | null = AUDIO_QUALITY_ORDER.includes(picked.quality as AudioQualityPreference)
        ? picked.quality as AudioQualityPreference
        : lxQualityToHost(picked.quality);
    return { scriptName: picked.scriptName, platform: picked.platform, quality };
};

/** 洛雪模组 client 转发的「后台补档完成」事件名，main → client 用 rpc.send，client → 宿主用这个 DOM 事件。 */
const QUALITIES_FILLED_EVENT = 'folia:lx-qualities-filled';

/**
 * 读当前洛雪载体的出声情况。active 为 false 时不发 RPC（当前歌不是洛雪载体，没必要问）。
 *
 * 只做两件事：
 *   1) 读「脚本名 + 实际出声的档位」，用来点亮下拉、如实显示退档结果；
 *   2) 这首歌这一轮还没预热过时，请 main 把全档地址提前备好（每首歌只请一次）。
 * 档位**列表**不从这里来——它是音源的固定能力，读一次就够，不会因为一次取址而缩水。
 */
export const useLxCarrierAudio = (
    active: boolean,
    carrierId = '',
): { info: LxCarrierAudio | null; refresh: () => void } => {
    const [info, setInfo] = useState<LxCarrierAudio | null>(null);
    const [tick, setTick] = useState(0);
    // 已经请求过预热的歌：换歌才重新请，同一首不重复开工。
    const warmedRef = useRef(new Set<string>());

    useEffect(() => {
        if (!active) {
            warmedRef.current.clear();
            setInfo(null);
            return;
        }
        let alive = true;

        const load = () => readState().then(state => {
            if (!alive) return;
            setInfo(deriveLxCarrierAudio(state, carrierId));
            // 预热只对认得出来的那首做；认不出来就别测，免得替别的歌白跑一趟。
            if (!carrierId || warmedRef.current.has(carrierId)) return;
            warmedRef.current.add(carrierId);
            void warmUpQualities(carrierId).catch(() => { /* 预热失败不影响显示，切档时再现场取 */ });
        }).catch(() => { /* 读失败保留上一份：别让下拉因为一次 RPC 抖动弹回 */ });

        const bus = typeof window === 'undefined' ? null : window;
        const reload = () => { void load(); };
        bus?.addEventListener(QUALITIES_FILLED_EVENT, reload);
        reload();
        return () => {
            alive = false;
            bus?.removeEventListener(QUALITIES_FILLED_EVENT, reload);
        };
    }, [active, carrierId, tick]);

    return { info, refresh: () => setTick(value => value + 1) };
};
