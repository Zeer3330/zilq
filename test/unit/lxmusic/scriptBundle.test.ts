import { describe, expect, it } from 'vitest';
import { BUILTIN_SCRIPT_BUNDLES, bundleDownloadUrls, extractScriptUrls, isGenericScriptFileName, libraryReadUrl, scriptFallbackName } from '../../../sources/lxmusic/main/scriptBundle';

// 一键导入：从网页 / README 里抓出脚本下载地址，镜像前缀和 GitHub blob 都还原成 raw 地址。

describe('extractScriptUrls', () => {
    it('keeps raw GitHub and jsDelivr script links, drops duplicates', () => {
        const text = `
          https://raw.githubusercontent.com/pdone/lx-music-source/main/xinghai/latest.js
          https://cdn.jsdelivr.net/gh/pdone/lx-music-source@main/xinglan/latest.js
          https://raw.githubusercontent.com/pdone/lx-music-source/main/xinghai/latest.js
          https://raw.githubusercontent.com/pdone/lx-music-source/main/README.md
        `;
        expect(extractScriptUrls(text)).toEqual([
            'https://raw.githubusercontent.com/pdone/lx-music-source/main/xinghai/latest.js',
            'https://cdn.jsdelivr.net/gh/pdone/lx-music-source@main/xinglan/latest.js',
        ]);
    });

    it('unwraps mirror prefixes and converts GitHub blob links', () => {
        const text = `
          https://gh-proxy.org/https://raw.githubusercontent.com/pdone/lx-music-source/main/fish/latest.js
          https://ghfast.top/https://raw.githubusercontent.com/pdone/lx-music-source/main/grass/latest.js
          https://github.com/pdone/lx-music-source/blob/main/huanyin/latest.js
        `;
        expect(extractScriptUrls(text)).toEqual([
            'https://raw.githubusercontent.com/pdone/lx-music-source/main/fish/latest.js',
            'https://raw.githubusercontent.com/pdone/lx-music-source/main/grass/latest.js',
            'https://raw.githubusercontent.com/pdone/lx-music-source/main/huanyin/latest.js',
        ]);
    });

    it('returns nothing for a page without script links', () => {
        expect(extractScriptUrls('<html>no scripts here</html>')).toEqual([]);
    });
});

describe('libraryReadUrl', () => {
    it('reads a GitHub repository README', () => {
        expect(libraryReadUrl('https://github.com/pdone/lx-music-source'))
            .toBe('https://raw.githubusercontent.com/pdone/lx-music-source/HEAD/README.md');
    });

    it('leaves a plain page URL alone', () => {
        expect(libraryReadUrl('https://awaw.cc/post/lx-music-source')).toBe('https://awaw.cc/post/lx-music-source');
    });
});

describe('builtin bundles', () => {
    it('includes the verified pdone repository and the user supplied page', () => {
        expect(BUILTIN_SCRIPT_BUNDLES.map(b => b.url)).toEqual(expect.arrayContaining([
            'https://github.com/pdone/lx-music-source',
            'https://awaw.cc/post/lx-music-source',
        ]));
    });
});

describe('bundleDownloadUrls', () => {
    it('tries ghfast first, then direct, then the configured mirror', () => {
        const raw = 'https://raw.githubusercontent.com/pdone/lx-music-source/main/xinghai/latest.js';
        expect(bundleDownloadUrls(raw, true)).toEqual([
            `https://ghfast.top/${raw.replace('https://', '')}`,
            raw,
            `https://gh-proxy.org/${raw.replace('https://', '')}`,
        ]);
    });

    it('does not add mirrors when the switch is off', () => {
        expect(bundleDownloadUrls('https://awaw.cc/a.js', false)).toEqual(['https://awaw.cc/a.js']);
    });
});

describe('isGenericScriptFileName', () => {
    it('does not treat latest.js as a unique script identity', () => {
        expect(isGenericScriptFileName('latest.js')).toBe(true);
        expect(isGenericScriptFileName('LATEST.JS')).toBe(true);
        expect(isGenericScriptFileName('xinghai.js')).toBe(false);
    });
});

describe('scriptFallbackName', () => {
    it('uses the library folder, not the shared latest.js basename', () => {
        expect(scriptFallbackName('https://raw.githubusercontent.com/pdone/lx-music-source/main/xinghai/latest.js')).toBe('xinghai');
        expect(scriptFallbackName('https://cdn.jsdelivr.net/gh/pdone/lx-music-source@main/ikun/latest.js')).toBe('ikun');
    });
});
