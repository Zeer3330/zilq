// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import type { SettingsSectionId } from '../../../src/components/modal/settings/navigation/settingsNavModel';

// test/unit/settings/settingsAnchorCoverage.test.ts
// A command or a link that names an anchor also names, through settingsAnchorModel, the page to
// open it on. Both halves are invisible when wrong: the command still runs, it just lands nowhere.
// This holds the table against the options the pages declare.
// 页声明里有平台条件排（DesktopPage 的 MAC_ONLY / WIN_ONLY 在模块加载时按 window.electron.platform 过滤）：
// 锚点表与平台无关，覆盖检查须跨平台取并集——锚点只要在它真实存在的那个平台上被页声明 carrying 即算覆盖。

const PLATFORMS: (string | undefined)[] = ['win32', 'darwin', 'linux', undefined];

const loadFor = async (platform: string | undefined) => {
    vi.resetModules();
    (window as unknown as { electron?: { platform: string } }).electron = platform ? { platform } : undefined;
    const { SETTINGS_ANCHOR_DEFINITIONS } = await import('../../../src/utils/settingsAnchorModel');
    const { SETTINGS_PAGE_OPTIONS } = await import('../../../src/components/modal/settings/pages');
    return { anchors: SETTINGS_ANCHOR_DEFINITIONS, pages: SETTINGS_PAGE_OPTIONS };
};

const carries = (options: readonly { id: string; group: { id: string } }[], id: string) => (
    options.some(declaredOption => declaredOption.id === id || declaredOption.group.id === id)
);

/** `loadFor` 会先 resetModules 再置平台：几个变体必须串行载入，并发会共用最后一次的模块实例。载一次两个断言共用。 */
let variantsOnce: Promise<Awaited<ReturnType<typeof loadFor>>[]> | undefined;
const loadAll = () => (variantsOnce ??= (async () => {
    const variants: Awaited<ReturnType<typeof loadFor>>[] = [];
    for (const platform of PLATFORMS) variants.push(await loadFor(platform));
    return variants;
})());

describe('settings anchors', () => {
    // The page carries the id itself: it is the id of a group or of an option among the options
    // the page declares, which is what a landing looks for. A string that merely appears in the
    // page's source is no proof.
    it('are each carried by the page of their category, as a group or an option it declares', async () => {
        const variants = await loadAll();
        const { anchors } = variants[0];
        const declared = Object.entries(anchors) as [string, { section: string }][];
        const nowhere = declared
            .filter(([id, definition]) => !variants.some(variant => carries(
                variant.pages[definition.section as SettingsSectionId] ?? [], id,
            )))
            .map(([id, definition]) => `${id} is not on the ${definition.section} page`);

        expect(nowhere).toEqual([]);
    }, 30000);

    // A landing looks for the id on the page the table names. The same id on a second page is a
    // second place the command could have meant, and nothing says which.
    it('are each declared on one page only', async () => {
        const variants = await loadAll();
        const { anchors } = variants[0];
        const declared = Object.entries(anchors) as [string, { section: string }][];
        const elsewhere = declared.flatMap(([id, definition]) => variants.flatMap(variant => (
            Object.entries(variant.pages) as [string, readonly { id: string; group: { id: string } }[]][]
        )
            .filter(([section, options]) => section !== definition.section && carries(options, id))
            .map(([section]) => `${id} is also on the ${section} page`)));

        expect(elsewhere).toEqual([]);
    }, 30000);
});