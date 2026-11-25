import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { LibraryHomeTabKey } from '../../../../library/core/home/homeModel.contract';
import type {
    DeskAccountSummary,
    DeskCollectionKind,
    DeskHomeView,
    DeskPlatformId,
    DeskSong,
} from './deskTypes';

// src/components/app/home/desk/DeskPanel.tsx
// 探索台：首页新增的一级组（fork 自建页），跨平台的探索入口。
//
// 数据来自主进程（electron/desk/）：探索台用自己的平台凭据出网，不碰宿主的 provider 会话。
// 页面本身不直接发网络请求——渲染层拿不到 cookie，也不需要拿到。

type DeskNavGroup = { key: string; label: string; active: boolean; disabled?: boolean };
export type DeskNav = {
    groups: readonly DeskNavGroup[];
    onSelect(key: LibraryHomeTabKey): void;
};

/** 平台的颜色与文案：图标块用，顺序就是左栏顺序 */
const PLATFORM_META: Record<DeskPlatformId, { label: string; tint: string }> = {
    netease: { label: '网易云', tint: 'linear-gradient(135deg,#B0231F,#E45757)' },
    kugou: { label: '酷狗', tint: 'linear-gradient(135deg,#2B3A8F,#4B6BD6)' },
    qq: { label: 'QQ 音乐', tint: 'linear-gradient(135deg,#1F7A3D,#39B54A)' },
};

const PLATFORM_ORDER: readonly DeskPlatformId[] = ['netease', 'kugou', 'qq'];

type Section = 'recommend' | 'charts' | 'new';
const SECTIONS: ReadonlyArray<{ id: Section; label: string }> = [
    { id: 'recommend', label: '推荐' },
    { id: 'charts', label: '排行榜' },
    { id: 'new', label: '新歌' },
];

const fmtCount = (value: number) => (value >= 10000 ? `${(value / 10000).toFixed(value >= 100000 ? 0 : 1)} 万` : String(value || 0));
const fmtDuration = (ms: number | null) => {
    if (!ms || ms <= 0) return '--:--';
    const total = Math.round(ms / 1000);
    return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
};

/** 后端还没接的平台（QQ）在界面里也列出来，只是标「未接入」，点了不切。 */
const isWired = (id: DeskPlatformId) => id === 'netease' || id === 'kugou';

export default function DeskPanel({ className = '', nav }: { className?: string; nav?: DeskNav }) {
    const api = typeof window !== 'undefined' ? window.electron?.desk : undefined;

    const [platform, setPlatform] = useState<DeskPlatformId>('netease');
    const [section, setSection] = useState<Section>('recommend');
    const [home, setHome] = useState<DeskHomeView | null>(null);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [accounts, setAccounts] = useState<Record<string, DeskAccountSummary>>({});

    const [query, setQuery] = useState('');
    const [search, setSearch] = useState<{ keyword: string; songs: DeskSong[] } | null>(null);
    const [searching, setSearching] = useState(false);

    const [detail, setDetail] = useState<{
        id: string;
        kind: DeskCollectionKind;
        title: string;
        songs: DeskSong[];
        loading: boolean;
        error: string | null;
    } | null>(null);

    const [cookieOpen, setCookieOpen] = useState(false);
    const [cookieDraft, setCookieDraft] = useState('');
    const [cookieBusy, setCookieBusy] = useState(false);
    const [cookieMsg, setCookieMsg] = useState<string | null>(null);

    /** 只认最后一次请求：快速切平台时旧的回应不能盖住新的 */
    const loadSeq = useRef(0);

    const loadHome = useCallback(async (target: DeskPlatformId) => {
        if (!api) return;
        const seq = ++loadSeq.current;
        setLoading(true);
        setError(null);
        try {
            const view = await api.home(target);
            if (seq !== loadSeq.current) return;
            setHome(view);
        } catch (err) {
            if (seq !== loadSeq.current) return;
            setHome(null);
            setError(err instanceof Error ? err.message : String(err));
        } finally {
            if (seq === loadSeq.current) setLoading(false);
        }
    }, [api]);

    useEffect(() => {
        if (!api) return;
        let alive = true;
        void api.accounts().then((value) => { if (alive) setAccounts(value); }).catch(() => { });
        return () => { alive = false; };
    }, [api]);

    useEffect(() => {
        if (!api || !isWired(platform)) return;
        setDetail(null);
        setSearch(null);
        void loadHome(platform);
    }, [api, platform, loadHome]);

    const current = PLATFORM_META[platform];
    const account = accounts[platform];
    const failures = home?.failures ?? [];

    const openCollection = async (id: string, kind: DeskCollectionKind, title: string) => {
        if (!api) return;
        setDetail({ id, kind, title, songs: [], loading: true, error: null });
        try {
            const result = await api.collection(platform, id, kind);
            setDetail({ id, kind, title, songs: result.songs, loading: false, error: null });
        } catch (err) {
            setDetail({ id, kind, title, songs: [], loading: false, error: err instanceof Error ? err.message : String(err) });
        }
    };

    const runSearch = async () => {
        if (!api) return;
        const keyword = query.trim();
        if (!keyword) {
            setSearch(null);
            return;
        }
        setSearching(true);
        setDetail(null);
        try {
            const result = await api.search(platform, keyword);
            setSearch({ keyword: result.keyword, songs: result.songs });
        } catch (err) {
            setSearch({ keyword, songs: [] });
            setError(err instanceof Error ? err.message : String(err));
        } finally {
            setSearching(false);
        }
    };

    const saveCookie = async () => {
        if (!api) return;
        const typed = cookieDraft.trim();
        setCookieBusy(true);
        setCookieMsg(null);
        try {
            const next = typed ? await api.saveAccount(platform, typed) : await api.clearAccount(platform);
            setAccounts(next);
            setCookieDraft('');
            setCookieMsg(typed ? '已保存，接下来会用这个账号取数据' : '已清除');
            void loadHome(platform);
        } catch (err) {
            setCookieMsg(err instanceof Error ? err.message : String(err));
        } finally {
            setCookieBusy(false);
        }
    };

    const sectionCount = useMemo(() => {
        if (!home) return { recommend: 0, charts: 0, new: 0 };
        return { recommend: home.playlists.length, charts: home.ranks.length, new: home.songs.length };
    }, [home]);

    return (
        <div
            className={`flex h-full w-full min-w-0 flex-col overflow-hidden ${className || ''}`}
            // 盖层模式（bravais）必须不透明：下面还垫着 3D 墙，透出去会花。
            style={nav ? { background: 'var(--bg-color)' } : undefined}
        >
            {nav && (
                <header className="flex shrink-0 items-center gap-2 px-4 pb-2 pt-9">
                    <nav className="flex flex-wrap items-center gap-1" aria-label="首页分组">
                        {nav.groups.map((group) => (
                            <button
                                key={group.key}
                                type="button"
                                disabled={group.disabled}
                                aria-pressed={group.active}
                                onClick={() => nav.onSelect(group.key as LibraryHomeTabKey)}
                                className={`max-w-40 truncate rounded-full px-3 py-1.5 text-sm transition-opacity ${
                                    group.active ? 'bg-current/10 font-semibold' : 'opacity-70 hover:opacity-100 disabled:opacity-30'
                                }`}
                            >
                                {group.label}
                            </button>
                        ))}
                    </nav>
                </header>
            )}

            <div className="flex min-h-0 flex-1">
                {/* 左栏：平台 */}
                <aside className="flex w-52 min-w-44 shrink-0 flex-col gap-4 overflow-y-auto border-r border-black/10 px-3.5 py-5 dark:border-white/10">
                    <div className="px-1.5">
                        <p className="text-[15px] font-semibold tracking-tight">探索台</p>
                        <p className="text-[10.5px] opacity-50">自建页面 · 自备账号</p>
                    </div>
                    <div className="flex flex-col gap-0.5" role="tablist" aria-label="探索台平台">
                        {PLATFORM_ORDER.map((id) => {
                            const meta = PLATFORM_META[id];
                            const active = id === platform;
                            const wired = isWired(id);
                            const saved = accounts[id]?.saved;
                            return (
                                <button
                                    key={id}
                                    type="button"
                                    role="tab"
                                    aria-selected={active}
                                    disabled={!wired}
                                    onClick={() => { if (wired) setPlatform(id); }}
                                    className={`flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-left transition-colors ${
                                        active ? 'bg-black/10 dark:bg-white/12' : 'hover:bg-black/5 dark:hover:bg-white/8'
                                    } ${wired ? '' : 'opacity-40'}`}
                                >
                                    <span
                                        className="grid size-6 shrink-0 place-items-center rounded-md text-[10px] font-semibold text-white"
                                        style={{ background: meta.tint }}
                                    >
                                        {meta.label.slice(0, 1)}
                                    </span>
                                    <span className="min-w-0 flex-1">
                                        <span className="block text-[12.5px] font-medium leading-tight">{meta.label}</span>
                                        <span className="block truncate text-[10px] leading-tight opacity-50">
                                            {wired ? (saved ? `已带账号${accounts[id]?.nickname ? ` · ${accounts[id]?.nickname}` : ''}` : '匿名读取') : '未接入'}
                                        </span>
                                    </span>
                                    {wired && saved && <span className="size-1.5 shrink-0 rounded-full bg-emerald-500" aria-hidden />}
                                </button>
                            );
                        })}
                    </div>
                    <p className="mt-auto px-1.5 text-[10.5px] leading-relaxed opacity-50">
                        平台账号只存在本机（userData/desk-accounts.json），不经过 Folia 的登录态。
                    </p>
                </aside>

                {/* 右侧：当前平台 */}
                <main className="flex min-w-0 flex-1 flex-col overflow-hidden">
                    <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-1 px-6 pt-5">
                        <h2 className="text-[19px] font-semibold tracking-tight">{current.label}</h2>
                        <p className="text-[11px] opacity-50">
                            {account?.saved ? '用你自己的账号' : '匿名读取'}
                            {failures.length > 0 ? ` · ${failures.join('、')}没取到` : ''}
                        </p>
                        <div className="ml-auto flex items-center gap-1.5">
                            <input
                                value={query}
                                onChange={(event) => setQuery(event.target.value)}
                                onKeyDown={(event) => {
                                    if (event.key === 'Enter') void runSearch();
                                    if (event.key === 'Escape') { setQuery(''); setSearch(null); }
                                }}
                                placeholder={`在${current.label}里搜歌…`}
                                className="h-7 w-44 rounded-full border border-black/12 bg-transparent px-3 text-[12px] outline-none placeholder:opacity-40 focus:border-black/25 dark:border-white/15 dark:focus:border-white/30"
                            />
                            <button
                                type="button"
                                onClick={() => { setCookieOpen((open) => !open); setCookieMsg(null); }}
                                className={`h-7 rounded-full border px-3 text-[11.5px] transition-colors ${
                                    account?.saved
                                        ? 'border-emerald-500/40 text-emerald-600 dark:text-emerald-400'
                                        : 'border-black/15 hover:bg-black/5 dark:border-white/20 dark:hover:bg-white/8'
                                }`}
                            >
                                {account?.saved ? '账号' : '填凭据'}
                            </button>
                        </div>
                    </div>

                    {cookieOpen && (
                        <div className="mx-6 mt-3 rounded-xl border border-black/10 p-3 dark:border-white/12">
                            <p className="text-[11.5px] leading-relaxed opacity-70">
                                粘贴{current.label}的 Cookie（浏览器登录后从开发者工具复制整串），保存后用它取推荐/搜索。
                                Cookie 只写本机文件，不会下发到界面以外的地方。
                            </p>
                            <textarea
                                value={cookieDraft}
                                onChange={(event) => setCookieDraft(event.target.value)}
                                placeholder={account?.saved ? '已保存。想换账号就粘贴新的 Cookie；留空点保存=清除' : 'MUSIC_U=...; __csrf=...'}
                                rows={2}
                                className="mt-2 w-full resize-none rounded-lg border border-black/12 bg-transparent px-2.5 py-2 font-mono text-[11px] outline-none dark:border-white/15"
                            />
                            <div className="mt-2 flex items-center gap-2">
                                <button
                                    type="button"
                                    disabled={cookieBusy}
                                    onClick={() => void saveCookie()}
                                    className="rounded-full bg-current/10 px-3 py-1 text-[11.5px] font-medium disabled:opacity-40"
                                >
                                    {cookieBusy ? '保存中…' : cookieDraft.trim() ? '保存' : '清除'}
                                </button>
                                {cookieMsg && <span className="text-[11px] opacity-60">{cookieMsg}</span>}
                            </div>
                        </div>
                    )}

                    {detail ? (
                        <div className="mt-3 flex min-h-0 flex-1 flex-col px-6 pb-5">
                            <div className="flex items-center gap-2 pb-2">
                                <button
                                    type="button"
                                    onClick={() => setDetail(null)}
                                    className="rounded-full px-2 py-1 text-[11.5px] opacity-70 hover:bg-black/5 hover:opacity-100 dark:hover:bg-white/8"
                                >
                                    ← 返回
                                </button>
                                <p className="min-w-0 flex-1 truncate text-[13px] font-medium">{detail.title}</p>
                                <p className="shrink-0 text-[11px] opacity-50">
                                    {detail.loading ? '读取中…' : `${detail.songs.length} 首`}
                                </p>
                            </div>
                            {detail.error ? (
                                <p className="rounded-xl border border-dashed border-black/20 px-4 py-3 text-[12px] dark:border-white/25">
                                    取不到曲目：{detail.error}
                                </p>
                            ) : detail.loading ? (
                                <SongSkeleton />
                            ) : (
                                <SongRows songs={detail.songs} />
                            )}
                        </div>
                    ) : search ? (
                        <div className="mt-3 flex min-h-0 flex-1 flex-col px-6 pb-5">
                            <div className="flex items-center gap-2 pb-2">
                                <button
                                    type="button"
                                    onClick={() => { setQuery(''); setSearch(null); }}
                                    className="rounded-full px-2 py-1 text-[11.5px] opacity-70 hover:bg-black/5 hover:opacity-100 dark:hover:bg-white/8"
                                >
                                    ← 清空
                                </button>
                                <p className="min-w-0 flex-1 truncate text-[13px] font-medium">搜索「{search.keyword}」</p>
                                <p className="shrink-0 text-[11px] opacity-50">{searching ? '搜索中…' : `${search.songs.length} 首`}</p>
                            </div>
                            {search.songs.length ? <SongRows songs={search.songs} /> : (
                                <p className="text-[12px] opacity-55">没搜到结果。换一个关键词，或者先把凭据填上再试。</p>
                            )}
                        </div>
                    ) : (
                        <div className="mt-3 min-h-0 flex-1 overflow-y-auto px-6 pb-5">
                            <div className="mb-4 flex gap-1" role="tablist" aria-label="探索台区块">
                                {SECTIONS.map((item) => (
                                    <button
                                        key={item.id}
                                        type="button"
                                        role="tab"
                                        aria-selected={section === item.id}
                                        onClick={() => setSection(item.id)}
                                        className={`rounded-full border px-3 py-1 text-[12px] transition-colors ${
                                            section === item.id
                                                ? 'border-black/20 bg-black/8 dark:border-white/25 dark:bg-white/10'
                                                : 'border-transparent opacity-60 hover:opacity-90'
                                        }`}
                                    >
                                        {item.label}
                                        {home ? <span className="ml-1 opacity-50">{sectionCount[item.id]}</span> : null}
                                    </button>
                                ))}
                            </div>

                            {!api ? (
                                <Placeholder>探索台的数据在主进程里取，Web 版没有这一层。</Placeholder>
                            ) : loading && !home ? (
                                <CardSkeleton />
                            ) : error ? (
                                <div className="rounded-xl border border-dashed border-black/20 px-5 py-4 text-[12px] leading-relaxed dark:border-white/25">
                                    <p className="font-medium">取不到{current.label}的数据</p>
                                    <p className="mt-1 opacity-70">{error}</p>
                                    <button
                                        type="button"
                                        onClick={() => void loadHome(platform)}
                                        className="mt-2 rounded-full bg-current/10 px-3 py-1 text-[11.5px] font-medium"
                                    >
                                        重试
                                    </button>
                                </div>
                            ) : section === 'charts' ? (
                                home && home.ranks.length ? (
                                    <CardGrid
                                        items={home.ranks.map((rank) => ({
                                            id: rank.id,
                                            name: rank.name,
                                            cover: rank.cover,
                                            meta: rank.updateFrequency ?? '',
                                        }))}
                                        onOpen={(item) => void openCollection(item.id, 'rank', item.name)}
                                    />
                                ) : (
                                    <Placeholder>这个平台没有取到榜单。</Placeholder>
                                )
                            ) : section === 'new' ? (
                                home && home.songs.length ? <SongRows songs={home.songs} /> : <Placeholder>没有取到新歌。</Placeholder>
                            ) : home && home.playlists.length ? (
                                <CardGrid
                                    items={home.playlists.map((playlist) => ({
                                        id: playlist.id,
                                        name: playlist.name,
                                        cover: playlist.cover,
                                        meta: [playlist.playCount ? `${fmtCount(playlist.playCount)} 播放` : '', playlist.trackCount ? `${playlist.trackCount} 首` : '']
                                            .filter(Boolean)
                                            .join(' · '),
                                    }))}
                                    onOpen={(item) => void openCollection(item.id, 'special', item.name)}
                                />
                            ) : (
                                <Placeholder>这个平台没有取到推荐歌单。填上凭据通常就有了。</Placeholder>
                            )}
                        </div>
                    )}
                </main>
            </div>
        </div>
    );
}

/* ------------------------------- 小部件 ------------------------------- */

function Placeholder({ children }: { children: React.ReactNode }) {
    return (
        <p className="rounded-xl border border-dashed border-black/20 px-5 py-4 text-[12px] leading-relaxed opacity-80 dark:border-white/25">
            {children}
        </p>
    );
}

type CardItem = { id: string; name: string; cover: string | null; meta: string };

function CardGrid({ items, onOpen }: { items: CardItem[]; onOpen: (item: CardItem) => void }) {
    return (
        <div className="grid grid-cols-[repeat(auto-fill,minmax(132px,1fr))] gap-3.5">
            {items.map((item) => (
                <button
                    key={item.id}
                    type="button"
                    onClick={() => onOpen(item)}
                    className="group flex min-w-0 flex-col gap-1.5 text-left"
                >
                    <span className="relative block aspect-square w-full overflow-hidden rounded-xl bg-black/6 dark:bg-white/6">
                        {item.cover ? (
                            <img
                                src={item.cover}
                                alt=""
                                loading="lazy"
                                className="size-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
                            />
                        ) : (
                            <span className="grid size-full place-items-center text-[11px] opacity-40">歌单</span>
                        )}
                    </span>
                    <span className="line-clamp-2 text-[12px] leading-snug">{item.name}</span>
                    {item.meta && <span className="truncate text-[10.5px] opacity-50">{item.meta}</span>}
                </button>
            ))}
        </div>
    );
}

function SongRows({ songs }: { songs: DeskSong[] }) {
    return (
        <div className="min-h-0 flex-1 overflow-y-auto">
            <div className="grid grid-cols-[28px_minmax(0,1.7fr)_minmax(0,1fr)_56px] items-center gap-2 pb-1 text-[10.5px] opacity-45">
                <span>#</span>
                <span>曲名 / 歌手</span>
                <span>专辑</span>
                <span className="text-right">时长</span>
            </div>
            {songs.map((song, index) => (
                <div
                    key={`${song.id}-${index}`}
                    className="grid grid-cols-[28px_minmax(0,1.7fr)_minmax(0,1fr)_56px] items-center gap-2 rounded-md py-1.5 text-[12px] hover:bg-black/5 dark:hover:bg-white/6"
                >
                    <span className="text-[10.5px] tabular-nums opacity-40">{index + 1}</span>
                    <span className="min-w-0">
                        <span className="block truncate">{song.title}</span>
                        <span className="block truncate text-[10.5px] opacity-50">{song.artist}</span>
                    </span>
                    <span className="truncate text-[11px] opacity-55">{song.album ?? '—'}</span>
                    <span className="text-right text-[11px] tabular-nums opacity-50">{fmtDuration(song.durationMs)}</span>
                </div>
            ))}
        </div>
    );
}

function CardSkeleton() {
    return (
        <div className="grid grid-cols-[repeat(auto-fill,minmax(132px,1fr))] gap-3.5">
            {Array.from({ length: 8 }, (_, index) => (
                <div key={index} className="flex flex-col gap-2">
                    <div className="aspect-square w-full animate-pulse rounded-xl bg-black/6 dark:bg-white/6" />
                    <div className="h-2.5 animate-pulse rounded bg-black/8 dark:bg-white/8" />
                    <div className="h-2.5 w-2/3 animate-pulse rounded bg-black/8 dark:bg-white/8" />
                </div>
            ))}
        </div>
    );
}

function SongSkeleton() {
    return (
        <div className="flex flex-col gap-2">
            {Array.from({ length: 8 }, (_, index) => (
                <div key={index} className="h-8 animate-pulse rounded bg-black/6 dark:bg-white/6" />
            ))}
        </div>
    );
}
