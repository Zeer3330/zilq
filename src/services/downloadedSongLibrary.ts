import type { LyricData, LocalSong, SongResult } from '../types';
import type { LocalSongOnlineMetadata } from '../types/localLibrary';
import type { AudioQualityPreference } from '../types/onlineMusic';
import { getLocalSongs, saveLocalSong } from './db';
import { getSongResourceCacheKey } from './onlineMusic/resourceKeys';
import { saveToCache } from './db';
import { prepareLocalCoverBlob } from './localCoverAssetService';
import { getPlaybackSourceRef } from '../utils/appPlaybackGuards';
import { downloadFileTailKey, isSameFileSize } from '../utils/downloadedFilePath';
import { isSameSong, localSongIdentity, onlineSongIdentity } from '../utils/songIdentity';
import { buildLocalQueue } from './playbackAdapters';

// src/services/downloadedSongLibrary.ts
// 「下载即完整入库」：在线下载完成时，把这首歌作为一条完整的 LocalSong 写进 Folia 本地乐库。
// 元数据来自在线结果本身（精确身份，无需匹配补全），封面存本地字节，歌词存 id 缓存——
// 之后播放/看词按 id 直达本地资源，0 网络。

export interface DownloadedSongTicket {
    url: string;
    fileName: string;
    quality: string;
    viaScriptId: string;
    viaScriptName: string;
    expiresAt: number;
}

export interface RegisterDownloadedSongInput {
    ticket: DownloadedSongTicket;
    /** 用户看到的那首（官方源身份）：入库元数据、歌词缓存 key 都用它。 */
    song: SongResult;
    /** 实际下载载体（洛雪歌）：只用来记「音频来自哪个音源」。 */
    carrier?: SongResult;
    /** 落盘后的绝对路径。 */
    filePath: string;
    /** 字节数（主进程进度里的 received）。 */
    fileSize: number;
    /** 下载时已取到的歌词；没有就不写。 */
    lyrics?: LyricData | null;
    quality: AudioQualityPreference;
    /** 覆盖下载：本地库里已有的那条 id；落地时先移除它，再用新文件/元数据重建。 */
    replaceLocalSongId?: string;
}

const MIME_BY_EXT: Readonly<Record<string, string>> = {
    mp3: 'audio/mpeg', flac: 'audio/flac', m4a: 'audio/mp4', aac: 'audio/aac',
    ogg: 'audio/ogg', wav: 'audio/wav', opus: 'audio/ogg', wma: 'audio/x-ms-wma',
};

/** 同一首歌的不同档位各有自己的文件：文件名带上档位，才不会互相覆盖。 */
const QUALITY_TAG: Readonly<Record<AudioQualityPreference, string>> = {
    standard: '128k',
    high: '320k',
    ultra: 'Ultra',
    lossless: 'FLAC',
    hires: 'HiRes',
};

/**
 * 落盘文件名只按用户看到的那首官方歌来；扩展名来自载体实际拿到的音频格式。
 * 洛雪返回的 ticket.fileName 常带脚本自己的括号/后缀，不能直接当歌曲信息用。
 */
export const downloadFileNameOf = (song: SongResult, extension: string, quality?: AudioQualityPreference): string => {
    const artist = song.artists[0]?.name;
    const tag = quality ? ` (${QUALITY_TAG[quality]})` : '';
    return `${song.name}${artist ? ` - ${artist}` : ''}${tag}.${extension || 'mp3'}`;
};

/** 同一个文件在别处可能用 / 或 \ 写路径；本机路径不区分大小写。 */
const sameFilePath = (left: string, right: string): boolean => (
    left.replace(/\//g, '\\').toLowerCase() === right.replace(/\//g, '\\').toLowerCase()
);

/**
 * 曲库列表（App 的 loadLocalSongs）只在这个事件上重读，事件名与 localMusicService 的
 * LOCAL_MUSIC_UPDATED_EVENT 相同。不 import 那个模块：它连带一堆播放/匹配依赖，这里只要事件名。
 */
const notifyLocalLibraryUpdated = (): void => {
    if (typeof window === 'undefined') return;
    window.dispatchEvent(new CustomEvent('folia-local-music-updated'));
};

/**
 * 下载队列里一条已完成的进度只有文件路径，没有歌。按路径在本地乐库找到它，
 * 转成播放/歌单/红心都认识的 SongResult（本地身份、本地音频），供完成后的行内按钮用。
 */
export const findDownloadedSongByPath = async (filePath: string): Promise<SongResult | null> => {
    const localSong = (await getLocalSongs()).find(entry => sameFilePath(entry.filePath, filePath));
    if (!localSong) return null;
    return buildLocalQueue([localSong])[0] ?? null;
};

/**
 * 封面除了入库成本地资产，还写到音频旁边（<同名>.jpg/.png）：本地乐库重新扫到
 * 这个文件夹时（换机器、重装、手动重新导入）靠它认封面。失败只记日志，不影响下载本身。
 */
const writeCoverBesideFile = async (filePath: string, coverUrl: string | undefined): Promise<void> => {
    if (!coverUrl || typeof window === 'undefined') return;
    const saveCover = window.electron?.saveDownloadedSongCover;
    if (!saveCover) return;
    try {
        await saveCover(filePath, coverUrl);
    } catch (error) {
        console.warn('[DownloadedSong] cover file save failed', error);
    }
};

/** 下载完成 → 建乐库条目 + 封面字节 + 歌词缓存。失败只记日志，不影响下载本身。 */
export const registerDownloadedSong = async (input: RegisterDownloadedSongInput): Promise<LocalSong> => {
    const { ticket, song, carrier, filePath, fileSize, lyrics, quality, replaceLocalSongId } = input;
    const localSongs = await getLocalSongs();
    // 同一条已经入过库就不再写一遍（完成事件可能重放、或两次下载落到同一个文件）。
    const existingByPath = localSongs.find(entry => sameFilePath(entry.filePath, filePath));
    if (existingByPath && !replaceLocalSongId) return existingByPath;
    // 自动扫描可能抢先把同一个文件当成新导入建了一条（那条记的是「根文件夹/相对路径」，
    // 按路径查重查不到）。复用它的 id 写回下载记录：歌单与红心里的引用不断，库里也仍然只有一条。
    const scannedTwin = localSongs.find(entry => (
        entry.libraryOrigin !== 'download'
        && entry.id !== replaceLocalSongId
        && isSameFileSize(entry.fileSize, fileSize)
        && downloadFileTailKey(entry.filePath) === downloadFileTailKey(filePath)
    ));
    const ext = ticket.fileName.includes('.') ? ticket.fileName.slice(ticket.fileName.lastIndexOf('.') + 1).toLowerCase() : 'mp3';
    const ref = getPlaybackSourceRef(song);
    const providerId = ref.kind === 'online' ? ref.providerId : 'lxmusic';
    // 歌词是按官方歌取的：来源记官方 provider（kugou / netease / qq）；洛雪歌本身则用它的实际平台标记。
    const platformKey = (ref.kind === 'online' && typeof ref.providerData?.platformKey === 'string')
        ? ref.providerData.platformKey
        : undefined;
    const lyricsSource = providerId === 'lxmusic' && platformKey ? platformKey : providerId;

    // 封面字节按歌共用：同一首歌的其它档位已经存过封面就直接复用，不重复写 asset。
    const sibling = localSongs.find(entry => (
        entry.id !== replaceLocalSongId
        && entry.libraryOrigin === 'download'
        && entry.localCoverAssetId
        && isSameSong(localSongIdentity(entry), onlineSongIdentity(song))
    ));
    let localCoverAssetId: string | undefined = sibling?.localCoverAssetId ?? scannedTwin?.localCoverAssetId;
    const coverUrl = song.album.coverUrl;
    if (!localCoverAssetId && coverUrl) {
        try {
            const response = await fetch(coverUrl);
            if (response.ok) {
                const blob = await response.blob();
                const prepared = await prepareLocalCoverBlob(blob);
                localCoverAssetId = prepared?.assetId;
                if (localCoverAssetId) {
                    const { stageLocalCoverAsset } = await import('./localCoverAssetService');
                    stageLocalCoverAsset(localCoverAssetId, prepared?.blob);
                }
            }
        } catch (error) {
            console.warn('[DownloadedSong] cover save failed', error);
        }
    }

    // 封面同时写到音频旁边：重新导入这个文件夹（换机器、重装、手动导入）时扫描能认出来。
    await writeCoverBesideFile(filePath, coverUrl);

    // 身份是「用户看到的那首」：酷狗/网易/QQ 官方源歌就记官方源，
    // 音频字节来自洛雪载体这件事单独记在 carrierSource，不改歌的身份。
    const identitySource = providerId === 'lxmusic' && platformKey ? platformKey : providerId;    const onlineMetadata: LocalSongOnlineMetadata = {
        source: identitySource,
        songId: ref.kind === 'online' ? ref.mediaId : String(song.id),
        title: song.name,
        artists: song.artists.map(a => ({ name: a.name, id: a.id })),
        album: song.album.name ? { name: song.album.name, id: song.album.id } : undefined,
        coverUrl: coverUrl ?? undefined,
        matchMode: 'auto',
        matchedAt: Date.now(),
    };

    const localSong: LocalSong = {
        id: scannedTwin?.id ?? `download-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        fileName: ticket.fileName,
        filePath,
        duration: song.durationMs || 0,
        fileSize,
        mimeType: MIME_BY_EXT[ext] || 'audio/mpeg',
        addedAt: Date.now(),
        title: song.name,
        titleOrigin: 'import',
        importedMetadata: {
            title: song.name,
            titleSource: 'embedded',
            artistNames: song.artists.map(a => a.name),
            albumName: song.album.name,
        },
        onlineMetadata,
        localCoverAssetId,
        matchedLyrics: lyrics ?? undefined,
        matchedLyricsSongId: onlineMetadata.songId,
        matchedLyricsSource: lyricsSource,
        libraryOrigin: 'download',
        carrierSource: carrier ? 'lxmusic' : undefined,
        downloadQuality: quality,
    };

    // 覆盖下载：先移除本地库里那条旧的，再写新的（音质/元数据/歌词都以本次下载为准）。
    if (replaceLocalSongId) {
        const { deleteLocalSong } = await import('./db');
        await deleteLocalSong(replaceLocalSongId);
    }
    await saveLocalSong(localSong);
    if (lyrics && lyrics.lines.length > 0) {
        await saveToCache(getSongResourceCacheKey('lyric', song), lyrics);
    }
    // 曲库列表只在这个事件上重读：不通知的话，用户会看到「已下载」但本地库里没有这首歌。
    notifyLocalLibraryUpdated();
    return localSong;
};
