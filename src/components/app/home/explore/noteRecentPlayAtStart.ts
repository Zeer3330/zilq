import type { SongResult } from '../../../../types';
import { getNavidromeConfig } from '../../../../services/navidromeService';
import { useOnlineProviderAccountStore } from '../../../../stores/useOnlineProviderAccountStore';
import { getPlaybackSourceRef } from '../../../../utils/appPlaybackGuards';
import { navidromePlayAccount, noteSongPlayed } from './recentPlays';

// src/components/app/home/explore/noteRecentPlayAtStart.ts
// A song that is about to play goes into Folia's own recent plays at once, so the explore page's
// 「最近播放」 section refreshes with it instead of waiting for the five-second played report of
// useRecentPlaysRecorder. That report still follows the sound and only counts a listening later.
// The account is the one signed in at the moment the play starts, as it is in the recorder.

/** Records a play as soon as its song is shown; a song of another app's stage is left out. */
export const noteRecentPlayAtStart = (song: SongResult): void => {
    const source = getPlaybackSourceRef(song);
    if (!source || source.kind === 'stage') return;
    const accountId = source.kind === 'online'
        ? String(useOnlineProviderAccountStore.getState().accounts[source.providerId]?.user?.id ?? '')
        : source.kind === 'navidrome' ? navidromePlayAccount(getNavidromeConfig()) : '';
    noteSongPlayed(song, accountId);
};
