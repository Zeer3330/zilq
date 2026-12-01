import { describe, expect, it } from 'vitest';

// test/unit/electron/updateChannels.test.ts

const {
    compareVersions,
    getReleaseUrl,
    getUpdateDiscoveryConfig,
    getUpdateProviderConfig,
    parseUpdateMetadataVersion,
    resolveReleaseChannel,
} = require('../../../electron/updateChannels.cjs') as {
    compareVersions: (left: string, right: string) => number;
    getReleaseUrl: (channel: string | null, version: string, releasesUrl: string) => string;
    getUpdateProviderConfig: (
        releaseChannel: {
            updaterChannel: string | null;
            updateEnabled: boolean;
            rollingReleaseTag: string | null;
        },
        github: { owner: string; repo: string; stableTag?: string; mirror?: string },
    ) => Record<string, unknown> | null;
    getUpdateDiscoveryConfig: (
        releaseChannel: {
            updaterChannel: string | null;
            updateEnabled: boolean;
            rollingReleaseTag: string | null;
        },
        github: { owner: string; repo: string; stableTag?: string; mirror?: string },
    ) => { format: string; url: string } | null;
    parseUpdateMetadataVersion: (text: string) => string;
    resolveReleaseChannel: (version: string, declaredChannel?: string | null) => {
        id: string;
        updaterChannel: string | null;
        allowPrerelease: boolean;
        updateEnabled: boolean;
        rollingReleaseTag: string | null;
    };
};

describe('release update channels', () => {
    it('uses packaged metadata before inferring a legacy version suffix', () => {
        expect(resolveReleaseChannel('0.7.0-beta.1', 'internal')).toMatchObject({
            id: 'internal',
            updaterChannel: null,
            updateEnabled: false,
        });
    });

    it.each([
        ['0.7.0', 'realeco', 'latest', false],
        ['0.7.0-beta.123', 'limo', 'beta', true],
        ['0.7.0-alpha.123', 'cielo', 'alpha', true],
    ])('maps %s to the %s lane', (version, id, updaterChannel, allowPrerelease) => {
        expect(resolveReleaseChannel(version)).toMatchObject({ id, updaterChannel, allowPrerelease });
    });

    it('opens rolling prereleases instead of manufacturing a semver tag', () => {
        const releasesUrl = 'https://github.com/chthollyphile/folia-major/releases';

        expect(getReleaseUrl('limo', '0.7.0-beta.123', releasesUrl)).toBe(`${releasesUrl}/tag/limo`);
        expect(getReleaseUrl('cielo', '0.7.0-alpha.123', releasesUrl)).toBe(`${releasesUrl}/tag/cielo`);
        // fork：稳定通道发到固定的 stable release，发布页不再按版本号拼 tag。
        expect(getReleaseUrl('realeco', '0.7.0', releasesUrl)).toBe(`${releasesUrl}/tag/stable`);
    });

    it('reads rolling prerelease metadata directly instead of using the GitHub release feed', () => {
        const github = { owner: 'chthollyphile', repo: 'folia-major' };

        expect(getUpdateProviderConfig(resolveReleaseChannel('0.7.0-beta.123', 'limo'), github)).toEqual({
            provider: 'generic',
            url: 'https://github.com/chthollyphile/folia-major/releases/download/limo/',
            channel: 'beta',
            useMultipleRangeRequest: false,
        });
        expect(getUpdateProviderConfig(resolveReleaseChannel('0.7.0-alpha.123', 'cielo'), github)).toEqual({
            provider: 'generic',
            url: 'https://github.com/chthollyphile/folia-major/releases/download/cielo/',
            channel: 'alpha',
            useMultipleRangeRequest: false,
        });
    });

    it('reads the stable channel from its rolling release instead of the GitHub release feed', () => {
        // fork：realeco 也走 generic（固定 stable tag），不再需要 api.github.com。
        expect(getUpdateProviderConfig(
            resolveReleaseChannel('0.7.0', 'realeco'),
            { owner: 'chthollyphile', repo: 'folia-major' },
        )).toEqual({
            provider: 'generic',
            url: 'https://github.com/chthollyphile/folia-major/releases/download/stable/',
            channel: 'latest',
            useMultipleRangeRequest: false,
        });
    });

    it('builds discovery endpoints for stable and rolling channels', () => {
        const github = { owner: 'chthollyphile', repo: 'folia-major' };

        expect(getUpdateDiscoveryConfig(resolveReleaseChannel('0.7.3', 'realeco'), github)).toEqual({
            format: 'yaml',
            url: 'https://github.com/chthollyphile/folia-major/releases/download/stable/latest.yml',
        });
        expect(getUpdateDiscoveryConfig(resolveReleaseChannel('0.7.4-beta.1', 'limo'), github)).toEqual({
            format: 'yaml',
            url: 'https://github.com/chthollyphile/folia-major/releases/download/limo/beta.yml',
        });
    });

    it('compares stable and timestamped prerelease versions', () => {
        expect(compareVersions('0.7.4', '0.7.3')).toBe(1);
        expect(compareVersions('0.7.4', '0.7.4-beta.1788851094')).toBe(1);
        expect(compareVersions('0.7.4-beta.1788851094', '0.7.4-beta.1788763093')).toBe(1);
        expect(compareVersions('0.7.4-alpha.2', '0.7.4-alpha.10')).toBe(-1);
        expect(compareVersions('v0.7.4', '0.7.4')).toBe(0);
    });

    it('reads the version from electron-builder channel metadata', () => {
        expect(parseUpdateMetadataVersion("version: 0.7.4-beta.1788851094\nfiles:\n  - url: Folia.exe\n"))
            .toBe('0.7.4-beta.1788851094');
    });

    it('publishes the stable channel to one rolling release behind a mirror', () => {
        const github = { owner: 'Zeer3330', repo: 'zilq', mirror: 'https://ghfast.top/' };
        const base = 'https://ghfast.top/https://github.com/Zeer3330/zilq/releases/download/stable/';

        expect(getUpdateProviderConfig(resolveReleaseChannel('0.9.0', 'realeco'), github)).toEqual({
            provider: 'generic',
            url: base,
            channel: 'latest',
            useMultipleRangeRequest: false,
        });
        expect(getUpdateDiscoveryConfig(resolveReleaseChannel('0.9.0', 'realeco'), github)).toEqual({
            format: 'yaml',
            url: `${base}latest.yml`,
        });
    });

    it('accepts a mirror written without the trailing slash', () => {
        const github = { owner: 'Zeer3330', repo: 'zilq', mirror: 'https://ghfast.top' };

        expect(getUpdateProviderConfig(resolveReleaseChannel('0.9.0', 'realeco'), github)).toMatchObject({
            url: 'https://ghfast.top/https://github.com/Zeer3330/zilq/releases/download/stable/',
        });
    });

    it('drops a mirror that would build an unparseable URL', () => {
        // 少写协议或带路径都会拼出坏地址：退回直连，而不是让 setFeedURL 抛出去。
        for (const mirror of ['ghfast.top/', 'https://ghfast.top/proxy?u=', '', 42 as unknown as string]) {
            expect(getUpdateProviderConfig(
                resolveReleaseChannel('0.9.0', 'realeco'),
                { owner: 'Zeer3330', repo: 'zilq', mirror },
            )).toMatchObject({
                url: 'https://github.com/Zeer3330/zilq/releases/download/stable/',
            });
        }
    });
});
