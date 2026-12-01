import { buildExecuteShortcutIndex, resolveExecuteShortcut } from '../executeShortcuts';
import type { CommandPaletteCommand, CommandPaletteContext } from '../types';
import type { CommandPaletteSurface } from './types';

// src/components/command-palette/surfaces/executeModeSurface.ts
// Execute mode: the input is a key buffer, not a search box. As soon as the buffer names exactly
// one registered shortcut the command runs, so nothing here waits for Enter.

// Shortcuts resolve against the commands actually available, so a Linux-only key cannot fire on
// Windows even though the prefix-free check covers the whole registry.
// 命令清单由 commandRegistry 在模块装载时交进来，而不是这里 import 它：那边经 commands/index 会
// 反过来引到这个表面，直接 import 会成环（白屏：executeModeCommand 还没初始化）。
let commandSource: ((context: CommandPaletteContext) => CommandPaletteCommand[]) | null = null;

/** commandRegistry 装载时调用：把「当前可用的命令」交给执行模式。 */
export const setExecuteModeCommandSource = (source: (context: CommandPaletteContext) => CommandPaletteCommand[]): void => {
    commandSource = source;
};

const resolve = (context: CommandPaletteContext, buffer: string) => (
    commandSource
        ? resolveExecuteShortcut(buildExecuteShortcutIndex(commandSource(context)), buffer)
        : { status: 'none' as const }
);

export const executeModeSurface: CommandPaletteSurface = {
    load: () => import('./ExecuteModeSurfaceView'),
    useLiveQuery: true,
    onQueryChange: ({ context, query, executeCommand }) => {
        const resolution = resolve(context, query);
        return resolution.status === 'exact' ? executeCommand(resolution.command) : null;
    },
    // Enter is redundant in execute mode, but pressing it on a complete buffer should still work.
    onSubmit: ({ context, query, executeCommand }) => {
        const resolution = resolve(context, query);
        return resolution.status === 'exact' ? executeCommand(resolution.command) : false;
    },
    // Escape clears a half-typed buffer before it closes the palette.
    onEscape: ({ query, setQuery }) => {
        if (!query) {
            return false;
        }
        setQuery('');
        return true;
    },
    mapProps: ({ context, query, isDaylight, theme }) => {
        const resolution = resolve(context, query);
        return {
            isDaylight,
            theme,
            buffer: query,
            isInvalid: resolution.status === 'none',
            candidates: resolution.status === 'prefix' ? resolution.candidates : [],
        };
    },
};
