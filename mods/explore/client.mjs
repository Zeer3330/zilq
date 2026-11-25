// explore/client.mjs
// 平台探索台：在首页挂一个自绘的整页。骨架阶段只搭结构，不发任何网络请求。
//
// 后续接入（对应 mods/README.md 的稳定接口）：
//   · 平台数据：folium.net.fetch（需 mod.json 加 "net.fetch" 权限），自己带凭据调平台网关
//   · 凭据存储：模组自己的 storage（api.storage.paths），不经过宿主登录态
//   · 播放入队：把平台 id 交给 folium.omni.resolveSongs → folium.playback.playSong
//
// 页面里没有全局快捷键冲突：页面开着时宿主的搜索、页签切换都会让路，只有 Ctrl+K 放行。

const PLATFORMS = [
  { id: 'netease', label: '网易云', hint: '推荐 / 精选', tint: 'linear-gradient(135deg,#B0231F,#E45757)' },
  { id: 'kugou', label: '酷狗', hint: '推荐 / 排行榜 / 乐库', tint: 'linear-gradient(135deg,#2B3A8F,#4B6BD6)' },
  { id: 'qq', label: 'QQ 音乐', hint: '首页 feed / 排行', tint: 'linear-gradient(135deg,#1F7A3D,#39B54A)' },
];

const CSS = `
  * { box-sizing: border-box; }
  .ex { display: grid; grid-template-columns: min(212px, 26%) 1fr; height: 100%; font: 13px/1.6 var(--folium-font, system-ui, sans-serif); color: inherit; }
  .ex-rail { min-width: 0; display: flex; flex-direction: column; gap: 18px; padding: 20px 14px 16px; border-right: 1px solid color-mix(in srgb, currentColor 14%, transparent); }
  .ex-brand { display: flex; flex-direction: column; gap: 2px; padding: 0 6px; }
  .ex-brand b { font-size: 15px; letter-spacing: .01em; }
  .ex-brand span { font-size: 10.5px; opacity: .55; }
  .ex-list { display: flex; flex-direction: column; gap: 3px; }
  .ex-item { display: flex; align-items: center; gap: 9px; padding: 8px 9px; border: 0; border-radius: 9px; background: transparent; color: inherit; font: inherit; text-align: left; cursor: pointer; }
  .ex-item:hover { background: color-mix(in srgb, currentColor 7%, transparent); }
  .ex-item[aria-selected="true"] { background: color-mix(in srgb, currentColor 12%, transparent); }
  .ex-dot { flex: none; width: 22px; height: 22px; border-radius: 7px; display: grid; place-items: center; color: #fff; font-size: 10px; font-weight: 600; }
  .ex-txt { min-width: 0; display: flex; flex-direction: column; }
  .ex-txt b { font-size: 12.5px; font-weight: 600; }
  .ex-txt span { font-size: 10px; opacity: .5; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .ex-note { margin-top: auto; font-size: 10.5px; line-height: 1.65; opacity: .5; padding: 0 6px; }
  .ex-main { min-width: 0; min-height: 0; overflow-y: auto; padding: 22px 26px 28px; }
  .ex-head { display: flex; align-items: baseline; gap: 10px; flex-wrap: wrap; }
  .ex-head h2 { margin: 0; font-size: 19px; letter-spacing: -.01em; }
  .ex-head p { margin: 0; font-size: 11px; opacity: .5; }
  .ex-tabs { display: flex; gap: 4px; margin: 14px 0 18px; }
  .ex-tab { padding: 5px 11px; border-radius: 999px; border: 1px solid transparent; background: transparent; color: inherit; font: inherit; font-size: 12px; opacity: .6; cursor: pointer; }
  .ex-tab[aria-selected="true"] { opacity: 1; border-color: color-mix(in srgb, currentColor 22%, transparent); background: color-mix(in srgb, currentColor 8%, transparent); }
  .ex-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(148px, 1fr)); gap: 14px; }
  .ex-card { display: flex; flex-direction: column; gap: 8px; }
  .ex-cov { aspect-ratio: 1/1; border-radius: 10px; background: linear-gradient(140deg, color-mix(in srgb, currentColor 12%, transparent), color-mix(in srgb, currentColor 4%, transparent)); display: grid; place-items: center; }
  .ex-cov span { font-size: 10.5px; opacity: .45; }
  .ex-line { height: 8px; border-radius: 4px; background: color-mix(in srgb, currentColor 10%, transparent); }
  .ex-line.short { width: 46%; }
  .ex-empty { margin-top: 26px; padding: 18px 20px; border-radius: 12px; border: 1px dashed color-mix(in srgb, currentColor 22%, transparent); font-size: 12px; line-height: 1.8; opacity: .85; }
  .ex-empty b { font-size: 12.5px; }
  .ex-empty ol { margin: 8px 0 0; padding-left: 18px; }
  .ex-empty li { margin: 3px 0; }
  .ex-foot { display: flex; gap: 14px; flex-wrap: wrap; margin-top: 22px; font-size: 10.5px; opacity: .45; }
`;

/**
 * @param {import('../folium').FoliumClientApi} folium
 */
export default function activate(folium) {
  let handle = null;

  const register = () => {
    if (handle) return;
    handle = folium.registries.homeTabs.register({
      id: 'explore',
      order: 180,
      label: { 'zh-CN': '探索台', en: 'Explore' },
      mount(container, ctx) {
        const zh = String(ctx.locale || '').startsWith('zh');
        const t = (a, b) => (zh ? a : b);

        const style = document.createElement('style');
        style.textContent = CSS;

        const root = document.createElement('div');
        root.className = 'ex';

        const rail = document.createElement('aside');
        rail.className = 'ex-rail';

        const brand = document.createElement('div');
        brand.className = 'ex-brand';
        const brandName = document.createElement('b');
        brandName.textContent = t('探索台', 'Explore');
        const brandSub = document.createElement('span');
        brandSub.textContent = t('自建页面 · 骨架', 'Self-hosted page · skeleton');
        brand.append(brandName, brandSub);

        const list = document.createElement('div');
        list.className = 'ex-list';
        let active = PLATFORMS[0] && PLATFORMS[0].id;

        const items = PLATFORMS.map((p) => {
          const btn = document.createElement('button');
          btn.className = 'ex-item';
          btn.type = 'button';
          btn.setAttribute('aria-selected', String(p.id === active));
          const dot = document.createElement('span');
          dot.className = 'ex-dot';
          dot.style.background = p.tint;
          dot.textContent = p.label.slice(0, 1);
          const txt = document.createElement('span');
          txt.className = 'ex-txt';
          const name = document.createElement('b');
          name.textContent = p.label;
          const hint = document.createElement('span');
          hint.textContent = p.hint;
          txt.append(name, hint);
          btn.append(dot, txt);
          btn.addEventListener('click', () => {
            active = p.id;
            for (const [id, el] of Object.entries({ ...byId })) el.setAttribute('aria-selected', String(id === active));
            const cur = PLATFORMS.find((x) => x.id === active);
            title.textContent = cur ? cur.label : t('探索台', 'Explore');
            count.textContent = t(`${p.hint} · 待接入`, `${p.hint} · not wired yet`);
          });
          list.append(btn);
          return btn;
        });
        const byId = Object.fromEntries(PLATFORMS.map((p, i) => [p.id, items[i]]));

        const note = document.createElement('p');
        note.className = 'ex-note';
        note.textContent = t(
          '这个页面替换原先前端里的探索页：同一个入口，数据以后由模组自己取。',
          'This page replaces the old explore view: same entry, data fetched by the mod itself later.',
        );
        rail.append(brand, list, note);

        const main = document.createElement('main');
        main.className = 'ex-main';

        const head = document.createElement('div');
        head.className = 'ex-head';
        const title = document.createElement('h2');
        title.textContent = PLATFORMS[0] ? PLATFORMS[0].label : t('探索台', 'Explore');
        const count = document.createElement('p');
        count.textContent = t(`${PLATFORMS[0] ? PLATFORMS[0].hint : ''} · 待接入`, 'not wired yet');
        head.append(title, count);

        const tabs = document.createElement('div');
        tabs.className = 'ex-tabs';
        for (const [i, label] of [t('推荐', 'Home'), t('排行榜', 'Charts'), t('乐库', 'Library')].entries()) {
          const tab = document.createElement('button');
          tab.className = 'ex-tab';
          tab.type = 'button';
          tab.textContent = label;
          tab.setAttribute('aria-selected', String(i === 0));
          tabs.append(tab);
        }

        // 占位卡片：告诉眼睛"这里是内容区"，同时不假装有数据
        const grid = document.createElement('div');
        grid.className = 'ex-grid';
        for (let i = 0; i < 6; i++) {
          const card = document.createElement('div');
          card.className = 'ex-card';
          const cov = document.createElement('div');
          cov.className = 'ex-cov';
          const mark = document.createElement('span');
          mark.textContent = t('待接入', 'pending');
          cov.append(mark);
          const l1 = document.createElement('div');
          l1.className = 'ex-line';
          const l2 = document.createElement('div');
          l2.className = 'ex-line short';
          card.append(cov, l1, l2);
          grid.append(card);
        }

        const empty = document.createElement('div');
        empty.className = 'ex-empty';
        empty.innerHTML = '';
        const emptyTitle = document.createElement('b');
        emptyTitle.textContent = t('骨架已就位，下一步接数据', 'Skeleton is in place; next step is data');
        const steps = document.createElement('ol');
        for (const text of [
          t('把平台请求换成 folium.net.fetch（需要 net.fetch 权限）', 'Move platform requests to folium.net.fetch (needs the net.fetch permission)'),
          t('凭据存进模组自己的 storage，不碰宿主登录态', 'Keep credentials in the mod storage, leave the host session alone'),
          t('点歌时交给 folium.omni / folium.playback 入队播放', 'Hand a song to folium.omni / folium.playback to play'),
        ]) {
          const li = document.createElement('li');
          li.textContent = text;
          steps.append(li);
        }
        empty.append(emptyTitle, steps);

        const foot = document.createElement('div');
        foot.className = 'ex-foot';
        const minor = folium.host && folium.host.folium ? folium.host.folium.minor : 0;
        for (const text of [
          `Folium 1.${minor}`,
          `${t('语言', 'locale')} ${ctx.locale}`,
          t('离线骨架 · 未发请求', 'offline skeleton · no requests'),
        ]) {
          const s = document.createElement('span');
          s.textContent = text;
          foot.append(s);
        }

        main.append(head, tabs, grid, empty, foot);
        root.append(rail, main);
        container.append(style, root);

        folium.log.info('explore page mounted', { locale: ctx.locale });
        return () => {
          folium.log.info('explore page cleaned up');
        };
      },
    });
  };

  register();

  const command = folium.registries.commands.register({
    id: 'open',
    label: { 'zh-CN': '打开探索台', en: 'Open Explore' },
    run: () => {
      register();
      folium.ui.openHomeTab('explore');
    },
  });

  return () => {
    handle?.unregister();
    handle = null;
    command.unregister();
  };
}
