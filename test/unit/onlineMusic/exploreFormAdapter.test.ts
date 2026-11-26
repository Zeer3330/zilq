import { describe, expect, it } from 'vitest';
import { buildExplore } from '@/mods/folium/registries/sourceAdapter/catalog';
import { createSourceAdapterKit } from '@/mods/folium/registries/sourceAdapter/kit';
import { createFoliumSourceTextBook } from '@/mods/folium/registries/sourceText';
import type { FoliumSourceExplore, FoliumSourceExplorePage } from '@/mods/folium/sources/contract';

// test/unit/onlineMusic/exploreFormAdapter.test.ts
// 一处运行时白名单：source mod 发来的 section.form 经 buildExplore 转成宿主的 form。白名单是逐值判断、
// 不是类型穷举，所以新增 form 时很容易漏在这里——漏了就静默丢弃、界面回退到默认样式。这个用例
// 把「合法 form 原样透传、未知 form 丢弃」钉住，song-grid 也在其中。

const hostId = 'folium.form-adapter-test';
const kit = createSourceAdapterKit({
    modId: 'form-adapter-test',
    hostId,
    text: createFoliumSourceTextBook('form-adapter-test', hostId),
    tells: new Set(),
});

// source mod 交出的数据本就是 unknown（由 adapter 逐字段收），造 mock 时整体转一次即可。
const pageOf = (forms: unknown[]): FoliumSourceExplorePage => ({
    sections: forms.map(form => ({
        id: `section-${String(form)}`,
        title: 'Songs',
        form,
        items: [{ kind: 'song', song: { id: 's1', title: 'Song 1' } }],
    })),
} as unknown as FoliumSourceExplorePage);

const exploreWith = (page: FoliumSourceExplorePage): FoliumSourceExplore => ({
    getFeed: async () => page,
});

describe('buildExplore keeps a section form the host knows', () => {
    it('passes through every supported form, including song-grid', async () => {
        const supported = ['lead', 'lead-grid', 'row', 'row-fit', 'song-grid', 'solo'];
        const provider = buildExplore(kit, exploreWith(pageOf(supported)));
        const page = await provider.getFeed();
        expect(page.sections.map(section => section.form)).toEqual(supported);
    });

    it('drops an unknown form instead of forwarding it', async () => {
        const provider = buildExplore(kit, exploreWith(pageOf(['brand-new-form'])));
        const page = await provider.getFeed();
        expect(page.sections[0]?.form).toBeUndefined();
    });
});
