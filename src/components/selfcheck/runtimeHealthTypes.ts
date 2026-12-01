// src/components/selfcheck/runtimeHealthTypes.ts
// The shape the main process sends back from 设置 → 帮助 → 运行环境. No renderer-side interpretation
// of "is it there" - the main process stats the same files the analysis worker reads.

export type HealthStatus = 'ok' | 'missing' | 'damaged' | 'software' | 'unknown';

export type HealthItemId = 'beat_this' | 'htdemucs' | 'mnn' | 'ffmpeg' | 'steamAudio' | 'sourceMods' | 'gpu';

/** Fixed order: the two weights the repair button knows about come first. */
export const HEALTH_ITEM_IDS: readonly HealthItemId[] = [
    'beat_this',
    'htdemucs',
    'mnn',
    'ffmpeg',
    'steamAudio',
    'sourceMods',
    'gpu',
];

export type HealthItem = {
    status: HealthStatus;
    /** Never shown in full: paths contain the user's name, the status line is enough. */
    path?: string | null;
    bytes?: number;
    expected?: number;
    missing?: string[];
    active?: string | null;
    adapters?: number;
};

export type RuntimeHealthSnapshot = {
    scannedAt: number;
    components: Record<HealthItemId, HealthItem>;
    /** Only model names from shared/modelManifest.json; everything else needs a reinstall. */
    repairable: string[];
};

export type RepairProgress = { id: string; received: number; total: number };

export type RepairResult = { ok: boolean; from?: string; already?: boolean; error?: string };
