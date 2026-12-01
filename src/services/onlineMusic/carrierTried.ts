import type { SongResult } from '../../types';
import { getPlaybackSongKey } from '../../utils/appPlaybackGuards';

// src/services/onlineMusic/carrierTried.ts
// 「这首歌已经试过哪几家出声」的记录，给所有换载体的入口共用。
//
// 为什么需要：`carrierTrail` 只是播放选项里的一个字段，只有 playSong 那条路能把它带下去。
// 命令面板「改由其它音源播放」、音质页切档时换载体这两条路都没有它，于是同一个候选被反复问：
// 命令连点两次还是第一家、切档换到的那家放不出来就到此为止。失败一次就记一笔，下一个入口自然从下一家问起。
//
// 记的是「播放身份」的键（getPlaybackSongKey），不是对象本身：队列里的歌会被复制、replacePlaybackSong*
// 会换掉对象，按对象记会丢。成功出声（地址落地）时清掉——试通过的那家不该被永久排除。
// 只是「记忆」，不是真相：条目有上限，按最近使用淘汰；清不掉也只是多问一次，不会让歌放不了。

const MAX_TRACKED_SONGS = 64;

// 按最近使用排序（Map 的插入序），超上限时淘汰最久没碰过的那首。
const triedBySong = new Map<string, Set<string>>();

const touch = (key: string): Set<string> => {
    const existing = triedBySong.get(key);
    if (existing) {
        triedBySong.delete(key);
        triedBySong.set(key, existing);
        return existing;
    }
    const fresh = new Set<string>();
    triedBySong.set(key, fresh);
    while (triedBySong.size > MAX_TRACKED_SONGS) {
        const oldest = triedBySong.keys().next().value;
        if (oldest === undefined) break;
        triedBySong.delete(oldest);
    }
    return fresh;
};

/** 已经试过、且没成功的音源，按试的先后。没有记录时是空数组。 */
export const triedCarrierSourcesOf = (song: SongResult | null | undefined): string[] => {
    if (!song) return [];
    const key = getPlaybackSongKey(song);
    const found = triedBySong.get(key);
    if (!found) return [];
    touch(key);
    return [...found];
};

/** 记一笔：这一次由 `sourceId` 出声没成。同一个音源记多次也只算一条。 */
export const rememberCarrierTried = (song: SongResult | null | undefined, sourceId: string | null | undefined): void => {
    if (!song || !sourceId) return;
    touch(getPlaybackSongKey(song)).add(sourceId);
};

/** 这首歌已经放出声了：忘掉试过谁，下一次从第一家问起。 */
export const forgetTriedCarriers = (song: SongResult | null | undefined): void => {
    if (!song) return;
    triedBySong.delete(getPlaybackSongKey(song));
};

/** 测试用：清空全部记录。 */
export const resetTriedCarriers = (): void => {
    triedBySong.clear();
};
