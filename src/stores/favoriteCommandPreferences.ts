import { getStoredString, setStoredString } from './storagePrimitives';

// src/stores/favoriteCommandPreferences.ts
// The commands kept in the command palette's 「常用命令」 column (right of the matches). The
// listener pins a command from its row and unpins it from that column; the list is ordered, so a
// command pinned later stands lower.

export const FAVORITE_COMMANDS_STORAGE_KEY = 'command_palette_favorite_commands_v1';
export const MAX_FAVORITE_COMMANDS = 24;

/** The ids as stored: strings only, no repeats, no more than the column holds. */
export const normalizeFavoriteCommandIds = (value: unknown): string[] => {
    if (!Array.isArray(value)) {
        return [];
    }
    const seen = new Set<string>();
    const ids: string[] = [];
    for (const item of value) {
        if (typeof item !== 'string' || item.length === 0 || seen.has(item)) {
            continue;
        }
        seen.add(item);
        ids.push(item);
        if (ids.length >= MAX_FAVORITE_COMMANDS) {
            break;
        }
    }
    return ids;
};

export const readFavoriteCommandIds = (): string[] => {
    // getStoredString falls back without a window and for a missing or empty value.
    const stored = getStoredString(FAVORITE_COMMANDS_STORAGE_KEY, '');
    if (stored === '') {
        return [];
    }
    try {
        return normalizeFavoriteCommandIds(JSON.parse(stored));
    } catch {
        return [];
    }
};

export const writeFavoriteCommandIds = (commandIds: readonly string[]): void => {
    setStoredString(FAVORITE_COMMANDS_STORAGE_KEY, JSON.stringify(normalizeFavoriteCommandIds(commandIds)));
};
