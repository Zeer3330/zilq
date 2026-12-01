// sources/lxmusic/main/probeTypes.ts
// 探测结果格子类型，index（会话骨架）和 probeCache（落盘格式）共用，避免互相 import。

export interface ProbeCell {
    ok: boolean;
    note: string;
    /** 还没出结果：界面画「检测中」，落盘时不写。 */
    pending?: boolean;
}
