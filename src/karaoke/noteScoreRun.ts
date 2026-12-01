import { KARAOKE_NOTES_PREFIX } from '../services/analysis/beatGridKeys';
import { getFromCache, saveToCache } from '../services/db';
import type { Line } from '../types';
import type { KaraokeGuidePitch } from './guidePitchRun';
import { buildKaraokeNoteScore, type KaraokeNoteScore } from './lyricAlign';

// src/karaoke/noteScoreRun.ts
// 音符谱的读写：按曲目 key 存进分析缓存（`karaoke_notes_v1_<key>`）。
// 谱是纯函数从引导音高 + 歌词算出来的，缓存只省重算；读不到就现算，算不出返回 null。

/** 缓存里那份谱还有没有内容；坏数据（空音符）当没有，删掉重算。 */
const usable = (score: KaraokeNoteScore | null): score is KaraokeNoteScore => Boolean(
    score && Array.isArray(score.notes) && score.notes.length > 0,
);

/**
 * 取这首歌的音符谱：先看缓存，没有再算并写回。`key` 为空（还没读引导音高）时直接返回 null。
 * 缓存键只按曲目，不含歌词：同一首歌的歌词在一次分析里是同一份。
 */
export const loadKaraokeNoteScore = async (
    key: string | null,
    guide: KaraokeGuidePitch | null,
    lines: readonly Line[],
): Promise<KaraokeNoteScore | null> => {
    if (!key) return null;
    const cacheKey = `${KARAOKE_NOTES_PREFIX}${key}`;
    const cached = await getFromCache<KaraokeNoteScore>(cacheKey);
    if (usable(cached)) return cached;
    if (!guide || lines.length === 0) return null;
    const score = buildKaraokeNoteScore(guide, lines);
    if (!score) return null;
    await saveToCache(cacheKey, score);
    console.info(`[KaraokeNotes] ${key}: ${score.notes.length} notes, ${score.chars.length} chars`);
    return score;
};
