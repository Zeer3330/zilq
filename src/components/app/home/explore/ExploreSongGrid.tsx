import React from 'react';
import { motion } from 'framer-motion';
import { useTranslation } from 'react-i18next';
import { Download, Heart, ListEnd, ListPlus, Play } from 'lucide-react';
import type { SongResult } from '../../../../types';
import type { OmniExploreItem } from '../../../../types/onlineMusic';
import { canOpenPlaylistPickerFor, openAddSongsToPlaylist } from '../../../../stores/useAddToPlaylistStore';
import { useSongDownloadStore } from '../../../../stores/useSongDownloadStore';
import { canDownloadSong } from '../../../../utils/songDownloadAvailability';
import { useUnifiedSongLike } from '../../../../hooks/useUnifiedSongLike';
import { pressUnifiedSongLike } from '../../../../services/songLike/unifiedSongLike';
import { FOCUS_RING, Picture } from './ExploreParts';
import { faceOf } from './exploreFace';
import { LEVELS_CHIP, Levels, usePlaying } from './ExplorePlaying';
import { BODY, LINE, fromAfar, useArrivals, type Arrival } from './exploreMotion';
import { playNextInQueue, playNowInQueue } from '../../../../services/playback/explorePlayback';

// src/components/app/home/explore/ExploreSongGrid.tsx
// 一栏歌曲的平铺样式（form 'song-grid'，音符源平台自己的「每日推荐」这类一栏歌曲）。
// 每页八首、两列四行、卡片等大：一张卡是一条横向的歌——方角封面、歌名、歌手，右侧常驻一颗
// 收藏红心（收进 Folia「我喜欢的音乐」时填红），指上去才露出「播放」和「加入播放队列」。
// 时长不在这里写：这一栏的形状容不下它，操作按钮占了那一角。

/** 一条歌曲卡。 */
const SongTile: React.FC<{
    item: OmniExploreItem;
    arrival: Arrival;
    onPlay: () => void;
}> = ({ item, arrival, onPlay }) => {
    const { t } = useTranslation();
    const face = faceOf(item, t);
    const song = item.kind === 'song' ? item.song : null;
    const playing = usePlaying(item);
    // 和播放器红心同一个口径：平台收藏与 Folia「我喜欢的音乐」任一边点亮，这里就点亮。
    const liked = useUnifiedSongLike(song);
    const openDownload = useSongDownloadStore(state => state.openDialog);

    return (
        <motion.div
            variants={LINE}
            custom={arrival}
            transformTemplate={fromAfar}
            data-explore-card="song"
            data-explore-playing={playing ?? undefined}
            className="group relative flex min-w-0 items-center gap-3 rounded-lg bg-transparent p-2.5 transition-colors duration-200 hover:bg-[var(--ex-tint-faint)]"
        >
            {/* 封面：方角（只有一点圆角），和平台自己的歌曲条一致。整块点下去就是播放这一首。 */}
            <button
                type="button"
                onClick={onPlay}
                aria-label={face.title}
                className={`relative block h-12 w-12 shrink-0 overflow-hidden rounded-md bg-[var(--ex-tint-strong)] outline-none ${FOCUS_RING}`}
            >
                <Picture url={face.pictureUrl} size={160} className="h-full w-full" />
                {playing && <Levels className={`absolute bottom-0.5 right-0.5 ${LEVELS_CHIP}`} />}
                <span className="absolute inset-0 flex items-center justify-center bg-black/0 opacity-0 transition-all duration-200 group-hover:bg-black/35 group-hover:opacity-100 group-focus-within:opacity-100">
                    <Play size={16} fill="currentColor" className="text-white" />
                </span>
            </button>
            {/* 歌名与歌手：各占一行，长名字截断，不撑破格子。 */}
            <button type="button" onClick={onPlay} className="block min-w-0 flex-1 text-left">
                <span className="block truncate text-[13px] font-medium leading-snug">{face.title}</span>
                {face.subtitle && <span className="mt-0.5 block truncate text-[11px] leading-snug text-[color:var(--ex-soft)]">{face.subtitle}</span>}
            </button>
            {/* 指上去才浮出的一排操作：播放 → 下一首播放 → 加入歌单 → 下载。红心不在这里，它在最右常驻。
                不要给这排按钮再垫渐变的覆盖层：卡片本身悬浮时只铺 3% 的底色。 */}
            <span className="pointer-events-none absolute inset-y-0 right-9 flex items-center gap-0.5 opacity-0 transition-opacity duration-200 group-hover:pointer-events-auto group-hover:opacity-100 group-focus-within:pointer-events-auto group-focus-within:opacity-100">
                <button
                    type="button"
                    onClick={onPlay}
                    title={t('player.play')}
                    aria-label={t('player.play')}
                    className={`grid h-7 w-7 place-items-center rounded-md text-[color:var(--ex-soft)] transition-colors hover:bg-[var(--ex-tint-strong)] hover:text-[color:var(--text-primary)] ${FOCUS_RING}`}
                >
                    <Play size={15} fill="currentColor" strokeWidth={1.5} />
                </button>
                {song && (
                    <button
                        type="button"
                        onClick={() => playNextInQueue(song)}
                        title={t('queue.playNext')}
                        aria-label={t('queue.playNext')}
                        className={`grid h-7 w-7 place-items-center rounded-md text-[color:var(--ex-soft)] transition-colors hover:bg-[var(--ex-tint-strong)] hover:text-[color:var(--text-primary)] ${FOCUS_RING}`}
                    >
                        <ListEnd size={15} strokeWidth={1.8} />
                    </button>
                )}
                {song && canOpenPlaylistPickerFor(song) && (
                    <button
                        type="button"
                        onClick={() => openAddSongsToPlaylist([song])}
                        title={t('playlist.saveToPlaylist')}
                        aria-label={t('playlist.saveToPlaylist')}
                        className={`grid h-7 w-7 place-items-center rounded-md text-[color:var(--ex-soft)] transition-colors hover:bg-[var(--ex-tint-strong)] hover:text-[color:var(--text-primary)] ${FOCUS_RING}`}
                    >
                        <ListPlus size={15} strokeWidth={1.8} />
                    </button>
                )}
                {song && canDownloadSong(song) && (
                    <button
                        type="button"
                        data-explore-action="download"
                        onClick={() => openDownload(song)}
                        title={t('options.playerControlSlotAction_download')}
                        aria-label={t('options.playerControlSlotAction_download')}
                        className={`grid h-7 w-7 place-items-center rounded-md text-[color:var(--ex-soft)] transition-colors hover:bg-[var(--ex-tint-strong)] hover:text-[color:var(--text-primary)] ${FOCUS_RING}`}
                    >
                        <Download size={15} strokeWidth={1.8} />
                    </button>
                )}
            </span>
            {/* 常驻的收藏心形：收进 Folia「我喜欢的音乐」时用当前色填充。 */}
            {song && (
                <button
                    type="button"
                    onClick={() => { pressUnifiedSongLike(song); }}
                    title={t(liked ? 'player.unlike' : 'player.like')}
                    aria-label={t(liked ? 'player.unlike' : 'player.like')}
                    aria-pressed={liked}
                    className={`grid h-7 w-7 shrink-0 place-items-center rounded-md transition-colors hover:bg-[var(--ex-tint-strong)] ${FOCUS_RING}`}
                >
                    <Heart size={16} fill={liked ? 'currentColor' : 'none'} />
                </button>
            )}
        </motion.div>
    );
};

/** 一栏歌曲的网格：两列，每格等大；每页几条由 Shelf 切片（见 ExploreSections）。 */
export const SongGridBody: React.FC<{
    items: OmniExploreItem[];
    keys: string[];
    base: number;
    leave: number;
    calm: boolean;
    there: boolean;
    turns: boolean;
    /** 保留这些可选 props 以兼容调用方；歌曲卡的三个播放动作现在都走探索页播放桥。 */
    queue?: SongResult[];
    onPlaySong?: (song: SongResult, queue: SongResult[]) => void;
    onEnqueue?: (song: SongResult) => void;
}> = ({ items, keys, base, leave, calm, there, turns }) => {
    const arrivalOf = useArrivals(keys, base, calm, 0, there, turns);
    return (
        <motion.div
            data-explore-body
            data-explore-song-grid
            variants={BODY}
            custom={leave}
            initial="away"
            animate="here"
            exit="gone"
            className="grid grid-cols-2 gap-2.5 pb-2 pt-2 min-[1536px]:grid-cols-3 min-[2100px]:grid-cols-4"
        >
            {items.map((item, index) => (item.kind === 'song' ? (
                <SongTile
                    key={keys[index] ?? index}
                    item={item}
                    arrival={arrivalOf(keys[index] ?? String(index))}
                    onPlay={() => playNowInQueue(item.song)}
                />
            ) : null))}
        </motion.div>
    );
};

export default SongGridBody;
