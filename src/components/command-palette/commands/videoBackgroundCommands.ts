import { defineCommand, createSettingsCommand } from '../commandFactories';
import type { CommandPaletteCommand } from '../types';
import { selectDisplaySong, usePlaybackStore } from '../../../stores/usePlaybackStore';
import { songKeyOf, useVideoBackgroundStore } from '../../../videoBackground/videoBackgroundStore';

// src/components/command-palette/commands/videoBackgroundCommands.ts
// 「视频背景」的动作：开关、换片、重新搜索、忘掉手选、扫码登录、清缓存、直达设置页。
// 只有桌面端有这条链路（主进程搜索与取流），web 版不注册。

const hasBridge = () => Boolean(typeof window !== 'undefined' && window.electron?.videoBackground);

export const videoBackgroundCommands: CommandPaletteCommand[] = [
    defineCommand({
        id: 'video-background-toggle',
        platform: ['electron'],
        group: 'settings',
        title: 'Toggle video background',
        description: 'Turn the bilibili MV behind the lyrics on or off',
        keywords: ['mv', 'video', 'background', '视频背景', 'MV', '背景'],
        isAvailable: hasBridge,
        execute: () => {
            const state = useVideoBackgroundStore.getState();
            state.setSetting('enabled', !state.enabled);
            return true;
        },
    }),
    defineCommand({
        id: 'video-background-pick',
        platform: ['electron'],
        group: 'panel',
        title: 'Pick another MV',
        description: 'Choose from the candidates found for the current song',
        keywords: ['mv', 'pick', 'shuffle', '换一个视频', '挑片', 'MV'],
        isAvailable: hasBridge,
        execute: () => {
            useVideoBackgroundStore.getState().setPickerOpen(true);
            return true;
        },
    }),
    defineCommand({
        id: 'video-background-research',
        platform: ['electron'],
        group: 'panel',
        title: 'Search the MV again',
        description: 'Re-run the bilibili lookup for the current song',
        keywords: ['mv', 'research', 'search', '重新搜索', 'MV', '搜索'],
        isAvailable: hasBridge,
        execute: () => {
            const state = useVideoBackgroundStore.getState();
            const song = selectDisplaySong(usePlaybackStore.getState());
            if (!song) return false;
            void state.resolveForSong(song, { force: true, ignorePin: true });
            return true;
        },
    }),
    defineCommand({
        id: 'video-background-forget',
        platform: ['electron'],
        group: 'panel',
        title: 'Forget this song\'s MV pick',
        description: 'Let the automatic match choose again next time',
        keywords: ['mv', 'forget', 'pick', '忘掉', '手选', 'MV'],
        isAvailable: () => {
            if (!hasBridge()) return false;
            const key = songKeyOf(selectDisplaySong(usePlaybackStore.getState()));
            return Boolean(key && useVideoBackgroundStore.getState().pinned[key]);
        },
        execute: () => {
            useVideoBackgroundStore.getState().forgetPin(selectDisplaySong(usePlaybackStore.getState()));
            return true;
        },
    }),
    defineCommand({
        id: 'video-background-login',
        platform: ['electron'],
        group: 'settings',
        title: 'Sign in to bilibili for video background',
        description: 'Scan a QR code so MVs can play at 1080P or higher',
        keywords: ['bilibili', 'b站', 'login', '扫码', '登录', 'MV'],
        isAvailable: hasBridge,
        execute: () => {
            useVideoBackgroundStore.getState().setLoginOpen(true);
            return true;
        },
    }),
    defineCommand({
        id: 'video-background-clear-cache',
        platform: ['electron'],
        group: 'settings',
        title: 'Clear video background cache',
        description: 'Remove the MVs saved by this feature only',
        keywords: ['mv', 'cache', 'clear', '缓存', '清理', 'MV'],
        isAvailable: hasBridge,
        execute: () => {
            const state = useVideoBackgroundStore.getState();
            void window.electron?.videoBackground.cacheClear({
                mode: state.cacheDirMode,
                path: state.cacheDirPath,
            });
            return true;
        },
    }),
    createSettingsCommand(
        'video-background-settings',
        'Open video background settings',
        'Picture, quality, matching, cache and bilibili account',
        ['mv', 'video', 'background', '视频背景', '设置', 'MV'],
        'options',
        'videoBackground',
        { platform: ['electron'], isAvailable: hasBridge },
    ),
];
