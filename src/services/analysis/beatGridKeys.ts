// src/services/analysis/beatGridKeys.ts
// The storage key prefixes of the stored beat lists. A module of its own, importing nothing, so services/repositories/cacheRepository.ts can route and categorise these keys
// without importing beatGrid.ts and, through it, the database it is part of. The drum hits htdemucs
// reads for 智能动感模式 (drumHits.ts) are kept beside them, for the same reason, and so is the vocal
// envelope the same separation reads for 雾笺 (vocalEnvelope.ts).

/** final0's lists, which automix and the beat FX share; the prefix they always had. */
export const BEAT_GRID_PREFIX = 'beat_this_grid_';

/**
 * small0's lists, from when the beat FX ran it: nothing reads them now, but "clear analysis cache"
 * still clears them with the rest.
 */
const LEGACY_BEAT_GRID_PREFIXES = ['beat_this_small_grid_'] as const;

/** Whether `key` is a stored beat list, this version's or a legacy one. */
export const isBeatGridKey = (key: string): boolean =>
    [BEAT_GRID_PREFIX, ...LEGACY_BEAT_GRID_PREFIXES].some(prefix => key.startsWith(prefix));

/** A track's drum hits off htdemucs' drum stem (drumHits.ts); the version is part of the prefix. */
export const DRUM_HITS_PREFIX = 'drum_hits_v1_';

/** Whether `key` is a track's stored drum hits. */
export const isDrumHitsKey = (key: string): boolean => key.startsWith(DRUM_HITS_PREFIX);

/** A track's vocal envelope off htdemucs' vocal stem (vocalEnvelope.ts), for 雾笺; versioned likewise. */
export const VOCAL_ENVELOPE_PREFIX = 'vocal_envelope_v1_';

/** Whether `key` is a track's stored vocal envelope. */
export const isVocalEnvelopeKey = (key: string): boolean => key.startsWith(VOCAL_ENVELOPE_PREFIX);

/** K 歌从人声轨反推的引导音高（karaoke/guidePitchRun.ts），同一趟分轨读出来，按版本存。
 *  v4：帧级八度修复 + 逐帧人声 RMS，单 reader，分析最快；v5/v6 的多 reader 与帧级 Viterbi 已撤回。 */
export const KARAOKE_GUIDE_PREFIX = 'karaoke_guide_v4_';

/** 旧版本的引导音高缓存：仍然算「分析缓存」，清理时一起删，只是不再读。 */
const LEGACY_KARAOKE_GUIDE_PREFIXES = ['karaoke_guide_v2_', 'karaoke_guide_v3_', 'karaoke_guide_v5_', 'karaoke_guide_v6_'];

/** 换缓存版本时，旧 guide 仍可在新分析跑完前兜住画面。 */
export const legacyKaraokeGuideKeys = (key: string): string[] =>
    LEGACY_KARAOKE_GUIDE_PREFIXES.map(prefix => `${prefix}${key}`);

export const isKaraokeGuideKey = (key: string): boolean => key.startsWith(KARAOKE_GUIDE_PREFIX)
    || LEGACY_KARAOKE_GUIDE_PREFIXES.some(prefix => key.startsWith(prefix));

/** K 歌逐字对齐的音符谱（karaoke/noteScoreRun.ts）：由引导音高 + 歌词算出来，按曲目缓存。 */
export const KARAOKE_NOTES_PREFIX = 'karaoke_notes_v1_';

/** Whether `key` is a track's stored karaoke note score. */
export const isKaraokeNoteScoreKey = (key: string): boolean => key.startsWith(KARAOKE_NOTES_PREFIX);
