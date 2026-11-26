import React from 'react';
import { Heart, ListEnd, ListPlus, ListStart, Trash2 } from 'lucide-react';
import type { RowComponentProps } from 'react-window';
import { useUnifiedSongLike } from '../../hooks/useUnifiedSongLike';
import { getSongTag, isSongShownUnplayable } from '../../services/onlineMusic/songAvailability';
import { getSongArtistLabel } from '../../services/onlineMusic/songMetadata';
import { pressUnifiedSongLike } from '../../services/songLike/unifiedSongLike';
import { canOpenPlaylistPickerFor, openAddSongsToPlaylist } from '../../stores/useAddToPlaylistStore';
import { getPlaybackSongKey } from '../../utils/appPlaybackGuards';
import type { CommandPaletteMatch } from './types';

// src/components/command-palette/CommandPaletteQueueRow.tsx
// Renders one searchable queue entry. The heart stays at the row's right end; under the pointer
// the editing actions (play next, move to end, save to playlist, remove) sit to its left.

export type CommandPaletteQueueRowProps = {
    activeIndex: number;
    currentSongKey: string | null;
    isDaylight: boolean;
    isExecuting: boolean;
    labels: {
        moveToEnd: string;
        playNext: string;
        saveToPlaylist: string;
        remove: string;
        like: string;
        unlike: string;
        unavailable: string;
        video: string;
        artist: string;
        album: string;
    };
    matches: CommandPaletteMatch[];
    onActiveIndexChange: (index: number) => void;
    onExecuteMatch: (index: number) => Promise<boolean>;
    onMoveSongToEnd: (index: number) => void;
    onMoveSongToNext: (index: number) => void;
    onRemoveSong: (index: number) => void;
};

const CommandPaletteQueueRow = ({
    index,
    style,
    ariaAttributes,
    activeIndex,
    currentSongKey,
    isDaylight,
    isExecuting,
    labels,
    matches,
    onActiveIndexChange,
    onExecuteMatch,
    onMoveSongToEnd,
    onMoveSongToNext,
    onRemoveSong,
}: RowComponentProps<CommandPaletteQueueRowProps>): React.ReactElement | null => {
    const match = matches[index];
    const song = match?.command.queueSong;
    const queueIndex = match?.command.queueIndex;
    // 红心和播放器、速记簿、探索页共用一套口径；即使这一行暂时没有歌也要按同一顺序调 hook。
    const liked = useUnifiedSongLike(song);
    if (!match || !song || queueIndex === undefined) {
        return null;
    }

    const isSelected = index === activeIndex;
    const isPlaying = currentSongKey === getPlaybackSongKey(song);
    const unavailable = isSongShownUnplayable(song);
    const tag = getSongTag(song, labels);
    const selectedClass = isDaylight ? 'bg-black/10' : 'bg-white/10';
    const hoverClass = isDaylight ? 'hover:bg-black/[0.05]' : 'hover:bg-white/[0.06]';
    // 悬浮功能组和速记簿播放队列同一顺序；红心单独常驻在最右，不跟着 hover 出现。
    const actions = [
        { label: labels.playNext, icon: ListStart, action: onMoveSongToNext },
        { label: labels.moveToEnd, icon: ListEnd, action: onMoveSongToEnd },
        ...(canOpenPlaylistPickerFor(song)
            ? [{ label: labels.saveToPlaylist, icon: ListPlus, action: () => openAddSongsToPlaylist([song]) }]
            : []),
        { label: labels.remove, icon: Trash2, action: onRemoveSong },
    ];

    return (
        <div style={style} {...ariaAttributes} className="px-1 py-0.5">
            <div
                className={`group/queue-row relative h-full rounded-2xl ${
                    isSelected ? selectedClass : hoverClass
                } ${unavailable ? 'opacity-55' : ''}`}
            >
                <button
                    type="button"
                    disabled={isExecuting}
                    data-active={isPlaying}
                    onClick={() => {
                        onActiveIndexChange(index);
                        void onExecuteMatch(index);
                    }}
                    className="flex h-full w-full items-center gap-1.5 rounded-2xl px-2 pr-[11.5rem] text-left"
                >
                    <span
                        className={`h-7 w-1 shrink-0 rounded-full ${
                            isPlaying ? (isDaylight ? 'bg-zinc-700' : 'bg-white') : 'bg-transparent'
                        }`}
                    />
                    <span className="w-6 shrink-0 text-right font-mono text-[10px] tabular-nums opacity-40">
                        #{queueIndex + 1}
                    </span>
                    <span className="min-w-0 flex-1">
                        <span className="flex items-center gap-2">
                            <span className="truncate text-sm font-medium">{song.name}</span>
                            {tag && (
                                <span className="shrink-0 rounded-full border border-current/10 px-1.5 py-0.5 text-[9px] opacity-70">
                                    {tag}
                                </span>
                            )}
                        </span>
                        <span className="block truncate text-xs opacity-45">{getSongArtistLabel(song)}</span>
                        {match.queueReasons && match.queueReasons.length > 0 && (
                            <span className="absolute bottom-1.5 right-[11.5rem] flex gap-1">
                                {match.queueReasons.map(reason => (
                                    <span
                                        key={reason}
                                        className="rounded-full border border-current/10 px-1.5 py-0.5 text-[9px] opacity-55"
                                    >
                                        {reason === 'artist' ? labels.artist : labels.album}
                                    </span>
                                ))}
                            </span>
                        )}
                    </span>
                </button>
                {/* 悬浮操作组：不另铺底色，和常驻红心共用这一行的悬浮背景，免得两块底色割裂。 */}
                <span
                    className={`absolute right-9 top-1/2 flex -translate-y-1/2 items-center gap-0.5
                        pointer-events-none opacity-0 transition-opacity
                        group-hover/queue-row:pointer-events-auto group-hover/queue-row:opacity-100
                        focus-within:pointer-events-auto focus-within:opacity-100`}
                >
                    {actions.map(({ label, icon: Icon, action }) => (
                        <button
                            key={label}
                            type="button"
                            title={label}
                            aria-label={label}
                            onClick={(event) => {
                                event.stopPropagation();
                                if (event.detail > 0) {
                                    event.currentTarget.blur();
                                }
                                action(queueIndex);
                            }}
                            className={`rounded-lg p-2 transition-colors ${
                                isDaylight ? 'hover:bg-black/10' : 'hover:bg-white/10'
                            }`}
                        >
                            <Icon size={14} />
                        </button>
                    ))}
                </span>
                {/* 和播放器、探索页、速记簿同一颗红心，钉在行尾最右。 */}
                <button
                    type="button"
                    title={liked ? labels.unlike : labels.like}
                    aria-label={liked ? labels.unlike : labels.like}
                    aria-pressed={liked}
                    onClick={(event) => {
                        event.stopPropagation();
                        if (event.detail > 0) {
                            event.currentTarget.blur();
                        }
                        void pressUnifiedSongLike(song);
                    }}
                    style={liked ? { color: 'var(--pn-like, #f2607a)' } : undefined}
                    className={`absolute right-2 top-1/2 -translate-y-1/2 rounded-lg p-2 transition-colors ${
                        isDaylight ? 'hover:bg-black/10' : 'hover:bg-white/10'
                    }`}
                >
                    <Heart size={14} fill={liked ? 'currentColor' : 'none'} aria-hidden="true" />
                </button>
            </div>
        </div>
    );
};

export default CommandPaletteQueueRow;
