import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SongResult } from '@/types';

// test/unit/explore/noteRecentPlayAtStart.test.ts
// A play writes itself into Folia's recent plays as soon as its song is shown, so the explore
// page's 「最近播放」 section follows a newly played song instead of waiting for the sound report.

const recent = vi.hoisted(() => ({ noteSongPlayed: vi.fn(), navidromePlayAccount: vi.fn(() => 'me@host') }));
vi.mock('@/components/app/home/explore/recentPlays', () => recent);
const accounts = vi.hoisted(() => ({ accounts: {} as Record<string, { user: { id: string | number } | null }> }));
vi.mock('@/stores/useOnlineProviderAccountStore', () => ({ useOnlineProviderAccountStore: { getState: () => accounts } }));
const navidrome = vi.hoisted(() => ({ config: null as null | { serverUrl: string; username: string } }));
vi.mock('@/services/navidromeService', () => ({ getNavidromeConfig: () => navidrome.config }));

const { noteRecentPlayAtStart } = await import('@/components/app/home/explore/noteRecentPlayAtStart');

const song = (sourceRef: SongResult['sourceRef'], id = 'a'): SongResult => ({ id, name: `Song ${id}`, sourceRef } as unknown as SongResult);

describe('noteRecentPlayAtStart', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        accounts.accounts = { ytm: { user: { id: 'me' } } };
        navidrome.config = { serverUrl: 'https://host', username: 'me' };
    });

    it('records an online song under the account signed in when the play starts', () => {
        const playing = song({ kind: 'online', providerId: 'ytm', mediaId: 'a' });
        noteRecentPlayAtStart(playing);
        expect(recent.noteSongPlayed).toHaveBeenCalledWith(playing, 'me');
        accounts.accounts = {};
        noteRecentPlayAtStart(playing);
        expect(recent.noteSongPlayed).toHaveBeenLastCalledWith(playing, '');
    });

    it('records local and Navidrome songs under their own scopes, and leaves another app\'s song out', () => {
        const file = song({ kind: 'local', mediaId: 'file' });
        noteRecentPlayAtStart(file);
        expect(recent.noteSongPlayed).toHaveBeenLastCalledWith(file, '');
        const served = song({ kind: 'navidrome', mediaId: 'n1' });
        noteRecentPlayAtStart(served);
        expect(recent.navidromePlayAccount).toHaveBeenCalledWith(navidrome.config);
        expect(recent.noteSongPlayed).toHaveBeenLastCalledWith(served, 'me@host');
        noteRecentPlayAtStart(song({ kind: 'stage', mediaId: 'show' }));
        expect(recent.noteSongPlayed).toHaveBeenCalledTimes(2);
    });
});
