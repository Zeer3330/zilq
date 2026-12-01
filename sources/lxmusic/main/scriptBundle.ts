// sources/lxmusic/main/scriptBundle.ts
// 「自定义源探测」的一键抓取：从网页/README 里找出脚本下载地址，镜像前缀和 GitHub blob 都还原成 raw 地址。
// 这里只做纯文本处理，不联网、不执行第三方代码。

export interface ScriptBundle {
    id: string;
    label: string;
    url: string;
}

/** 已实测能按洛雪脚本契约导入的脚本库；也允许用户在界面上粘任意网页 / GitHub 仓库。 */
export const BUILTIN_SCRIPT_BUNDLES: readonly ScriptBundle[] = Object.freeze([
    { id: 'pdone', label: '洛雪音源合集（pdone）', url: 'https://github.com/pdone/lx-music-source' },
    { id: 'awaw', label: '洛雪音乐源清单（awaw.cc）', url: 'https://awaw.cc/post/lx-music-source' },
]);

/** GitHub 仓库地址 → README 的 raw 地址；普通网页原样返回。 */
export const libraryReadUrl = (input: string): string => {
    const url = input.trim();
    const repo = /^https:\/\/github\.com\/([^/#?]+)\/([^/#?]+)\/?$/i.exec(url);
    return repo
        ? `https://raw.githubusercontent.com/${repo[1]}/${repo[2]}/HEAD/README.md`
        : url;
};

const RAW = 'https://raw.githubusercontent.com/';

/** 把镜像包装 / GitHub blob / 直接 raw 的地址统一成可下载的 raw 地址；不是脚本就丢掉。 */
const normalizeScriptUrl = (raw: string): string | null => {
    let value = raw;
    try { value = decodeURIComponent(value); } catch { /* 原样 */ }
    const embedded = value.indexOf(RAW);
    if (embedded >= 0) value = value.slice(embedded);
    else {
        const blob = /^https:\/\/github\.com\/([^/]+)\/([^/]+)\/blob\/([^/]+)\/(.+)$/i.exec(value);
        if (blob) value = `${RAW}${blob[1]}/${blob[2]}/${blob[3]}/${blob[4]}`;
    }
    if (!value.startsWith(RAW) && !value.startsWith('https://cdn.jsdelivr.net/gh/')) return null;
    if (!/\.js(?:$|[?#])/.test(value)) return null;
    return value;
};

/** 从一段 HTML / Markdown 里抽出所有脚本地址，按出现顺序去重。 */
export const extractScriptUrls = (text: string): string[] => {
    const found: string[] = [];
    const seen = new Set<string>();
    for (const match of text.matchAll(/https?:\/\/[^\s"'<>)]+/g)) {
        const url = normalizeScriptUrl(match[0].replace(/&amp;/g, '&'));
        if (!url || seen.has(url)) continue;
        seen.add(url);
        found.push(url);
    }
    return found;
};

/**
 * 批量下载的地址尝试顺序：用户开了镜像就先走 ghfast.top（国内更快），再直连，
 * 最后才是模组默认的 gh-proxy.org。单个镜像卡住不会拖死整批。
 */
export const bundleDownloadUrls = (rawUrl: string, mirror: boolean): string[] => {
    const url = rawUrl.trim();
    if (!mirror) return [url];
    const bare = url.replace(/^https?:\/\//, '');
    return [`https://ghfast.top/${bare}`, url, `https://gh-proxy.org/${bare}`];
};

/** latest.js / index.js 是脚本库常见的通用入口名，不能拿它当脚本身份去匹配已有记录。 */
export const isGenericScriptFileName = (fileName: string): boolean => /^(latest|index|main|script)\.js$/i.test(fileName.trim());

/** 脚本没有 @name 时，用库里的目录名（xinghai/latest.js → xinghai）而不是通用的 latest.js。 */
export const scriptFallbackName = (url: string): string => {
    try {
        const parts = new URL(url).pathname.split('/').filter(Boolean);
        const base = parts.pop() ?? '';
        if (isGenericScriptFileName(base)) return parts.pop() ?? base.replace(/\.js$/i, '');
        return base.replace(/\.js$/i, '');
    } catch {
        return url.split('/').filter(Boolean).slice(-2)[0]?.replace(/\.js$/i, '') || 'script';
    }
};
