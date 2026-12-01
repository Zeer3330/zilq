import { electricPreset } from './electric';
import { DEFAULT_VOCAL_PRESET, type VocalPreset, type VocalPresetId } from './presetTypes';
import { retroPreset } from './retro';
import { stairwellPreset } from './stairwell';
import { studioPreset } from './studio';
import { theaterPreset } from './theater';

// src/karaoke/presets/index.ts
// 音效 preset 的注册表：数据文件，按界面顺序排好，不做 glob 自动发现（数量固定、顺序有人管）。

export const VOCAL_PRESETS: readonly VocalPreset[] = [
    studioPreset,
    theaterPreset,
    stairwellPreset,
    retroPreset,
    electricPreset,
];

const byId = new Map<VocalPresetId, VocalPreset>(VOCAL_PRESETS.map(preset => [preset.id, preset]));

/** 按 id 取 preset；未知 id 退回默认档（缓存/旧配置不会因此静音）。 */
export const presetOf = (id: string | null | undefined): VocalPreset => (
    (id ? byId.get(id as VocalPresetId) : undefined) ?? byId.get(DEFAULT_VOCAL_PRESET) ?? studioPreset
);

/** 界面上的下一档（命令面板循环切换用）。 */
export const nextPresetId = (id: VocalPresetId): VocalPresetId => {
    const index = VOCAL_PRESETS.findIndex(preset => preset.id === id);
    return VOCAL_PRESETS[(index + 1) % VOCAL_PRESETS.length].id;
};
