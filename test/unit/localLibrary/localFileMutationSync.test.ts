import { describe, expect, it } from 'vitest';
import type { LocalLibrarySnapshotNode } from '../../../src/types';
import {
    audioBaseOf,
    lyricBaseOf,
    mapSnapshotPaths,
    sidecarsOf,
    snapshotFilePaths,
} from '../../../src/components/local-library-manager/localFileMutationSync';

// test/unit/localLibrary/localFileMutationSync.test.ts
// 物理文件操作后同步 sidecar 歌词与导入快照的纯逻辑：改名/移动/删除要连歌词一起，
// 否则自动扫描会把改名的歌词当丢、把删掉的音频当新歌重新导入。

const tree: LocalLibrarySnapshotNode = {
    name: 'Root', relativePath: 'Root', hash: '',
    files: [
        { name: 'Root', relativePath: 'Root/a.mp3', kind: 'audio', size: 1, lastModified: 1, signature: 'x' },
    ],
    children: [{
        name: '歌手', relativePath: 'Root/歌手', hash: '',
        files: [
            { name: '晴天.mp3', relativePath: 'Root/歌手/晴天.mp3', kind: 'audio', size: 1, lastModified: 1, signature: 'x' },
            { name: '晴天.lrc', relativePath: 'Root/歌手/晴天.lrc', kind: 'lyric', size: 1, lastModified: 1, signature: 'x' },
            { name: '晴天.t.lrc', relativePath: 'Root/歌手/晴天.t.lrc', kind: 'translationLyric', size: 1, lastModified: 1, signature: 'x' },
            { name: '封面.jpg', relativePath: 'Root/歌手/封面.jpg', kind: 'cover', size: 1, lastModified: 1, signature: 'x' },
        ],
        children: [],
    }],
};

describe('base path helpers', () => {
    it('audioBaseOf strips the extension', () => {
        expect(audioBaseOf('Root/歌手/晴天.mp3')).toBe('Root/歌手/晴天');
        expect(audioBaseOf('Root/a.flac')).toBe('Root/a');
    });

    it('lyricBaseOf recognizes lyric and translation suffixes', () => {
        expect(lyricBaseOf('Root/歌手/晴天.lrc')).toBe('Root/歌手/晴天');
        expect(lyricBaseOf('Root/歌手/晴天.t.vtt')).toBe('Root/歌手/晴天');
        expect(lyricBaseOf('Root/歌手/晴天.krc')).toBe('Root/歌手/晴天');
        // 含音频扩展名的写法（晴天.mp3.lrc）也要归一到同一个 base。
        expect(lyricBaseOf('Root/歌手/晴天.mp3.lrc')).toBe('Root/歌手/晴天');
        expect(lyricBaseOf('Root/歌手/晴天.mp3.t.vtt')).toBe('Root/歌手/晴天');
        expect(lyricBaseOf('Root/歌手/封面.jpg')).toBeNull();
    });
});

describe('sidecarsOf', () => {
    it('returns only sidecar lyrics sharing the audio base', () => {
        expect(sidecarsOf(tree, 'Root/歌手/晴天.mp3').sort()).toEqual([
            'Root/歌手/晴天.lrc', 'Root/歌手/晴天.t.lrc',
        ]);
        expect(sidecarsOf(tree, 'Root/a.mp3')).toEqual([]);
    });
});

describe('mapSnapshotPaths', () => {
    it('renames files without mutating the input', () => {
        const next = mapSnapshotPaths(tree, path => path.endsWith('晴天.lrc') ? 'Root/歌手/新名.lrc' : path);
        expect(snapshotFilePaths(next)).toContain('Root/歌手/新名.lrc');
        expect(snapshotFilePaths(next)).not.toContain('Root/歌手/晴天.lrc');
        expect(snapshotFilePaths(tree)).toContain('Root/歌手/晴天.lrc'); // 原树未变
    });

    it('removes files when the map returns null', () => {
        const next = mapSnapshotPaths(tree, path => path.endsWith('.mp3') ? null : path);
        expect(snapshotFilePaths(next)).not.toContain('Root/歌手/晴天.mp3');
        expect(snapshotFilePaths(next)).not.toContain('Root/a.mp3');
        expect(snapshotFilePaths(next)).toContain('Root/歌手/晴天.lrc');
    });
});
