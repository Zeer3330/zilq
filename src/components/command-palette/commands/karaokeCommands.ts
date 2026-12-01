import { defineCommand } from '../commandFactories';
import type { CommandPaletteCommand } from '../types';
import { nextPresetId, presetOf } from '../../../karaoke/presets';
import { useKaraokeSettingsStore } from '../../../karaoke/karaokeSettingsStore';
import { useKaraokeTakeStore } from '../../../karaoke/karaokeTake';
import { focusKaraokeExport, hasKaraokeExportSurface } from '../../../karaoke/exportSurface';
import { useLibraryHomeSurfaceStore } from '../../../library/core/home/useLibraryHomeSurfaceStore';

// src/components/command-palette/commands/karaokeCommands.ts
// K 歌的音效动作：切音效 preset、开关智能伴唱。两个都只改偏好与会话态，
// 舞台上的人声链在准备阶段（prepareStems）读它们，所以命令本身不碰音频节点。

/** 首页 K 歌两页：和 createHomeTabCommand 同一条落点，只是 id 按 K 歌命令的命名空间写。 */
const homeTabCommand = (
    id: 'karaoke-home' | 'karaoke-mine',
    tab: 'karaoke-home' | 'karaoke-mine',
    keywords: string[],
): CommandPaletteCommand => defineCommand({
    id,
    group: 'navigation',
    platform: ['electron', 'web'],
    title: '',
    description: '',
    keywords,
    execute: (_input, context) => {
        if (!useLibraryHomeSurfaceStore.getState().tabs?.setTab(tab)) context.navigation.selectHomeViewTab(tab);
        context.navigation.navigateToHome();
        return true;
    },
});

export const karaokeCommands: CommandPaletteCommand[] = [
    homeTabCommand('karaoke-home', 'karaoke-home', ['karaoke', 'home', 'K 歌', '首页']),
    homeTabCommand('karaoke-mine', 'karaoke-mine', ['karaoke', 'mine', 'works', 'K 歌', '作品']),
    defineCommand({
        id: 'karaoke-vocal-preset',
        platform: ['electron', 'web'],
        group: 'settings',
        title: 'Karaoke: next voice preset',
        description: 'Cycle studio → theater → stairwell → retro → electric',
        keywords: ['karaoke', 'preset', 'voice', 'effect', '音效', 'K 歌', '修音', '混响'],
        execute: () => {
            const settings = useKaraokeSettingsStore.getState();
            const next = nextPresetId(settings.preset);
            settings.setPreset(next);
            useKaraokeTakeStore.getState().setPresetId(presetOf(next).id);
            return true;
        },
    }),
    defineCommand({
        id: 'karaoke-export',
        platform: ['electron', 'web'],
        group: 'panel',
        title: 'Open karaoke export',
        description: 'Jump to the export controls on the karaoke result panel',
        keywords: ['karaoke', 'export', 'dry vocal', '导出', '干声', 'K 歌'],
        // 结算页没开时这条命令无处可去，不在面板里冒充可用动作。
        isAvailable: () => hasKaraokeExportSurface(),
        execute: () => focusKaraokeExport(),
    }),
    defineCommand({
        id: 'karaoke-smart-guide-toggle',
        platform: ['electron', 'web'],
        group: 'settings',
        title: 'Toggle karaoke smart guide',
        description: 'Fade the original vocal in while you are off pitch or silent',
        keywords: ['karaoke', 'smart guide', 'guide vocal', '智能伴唱', '原唱', '跑调'],
        execute: () => {
            const settings = useKaraokeSettingsStore.getState();
            const next = !settings.smartGuide;
            settings.setSmartGuide(next);
            useKaraokeTakeStore.getState().setSmartGuideOn(next);
            return true;
        },
    }),
];
