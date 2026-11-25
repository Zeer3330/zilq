import { useState } from 'react';
import type { LibraryHomeTabKey } from '../../../../library/core/home/homeModel.contract';

// src/components/app/home/desk/DeskPanel.tsx
// 探索台：首页新增的一级组（fork 自建页），跨平台的探索入口。
//
// 第一版只搭骨架：左栏选平台、右侧区块占位，不发任何网络请求。
// 后续在这里接数据层（与 mods/explore 原型同源的请求逻辑会搬进来）：
//   · 平台网关请求（带自己的凭据）在主进程出网，经 preload 的 IPC 交给这里；
//   · 点歌走现有的在线播放/入队链路（与 explore 页同一批回调）。
//
// 注意：首页的两组表面（Grid3D 墙面 / Bravais 墙面）都挂这个组件；
// 布局用自适应网格，不做 3D 变换，嵌进哪边都成立。

const PLATFORMS = [
    { id: 'netease', label: '网易云', hint: '推荐 / 精选', tint: 'linear-gradient(135deg,#B0231F,#E45757)' },
    { id: 'kugou', label: '酷狗', hint: '推荐 / 排行榜 / 乐库', tint: 'linear-gradient(135deg,#2B3A8F,#4B6BD6)' },
    { id: 'qq', label: 'QQ 音乐', hint: '首页 feed / 排行', tint: 'linear-gradient(135deg,#1F7A3D,#39B54A)' },
] as const;

export type DeskPlatformId = (typeof PLATFORMS)[number]['id'];

const SECTIONS = ['推荐', '排行榜', '乐库'] as const;

const PLACEHOLDER_CARDS = 6;

/**
 * Bravais 墙面用的是 3D 拼贴引擎，平板页面不适合画在墙上；desk 在 bravais 里以整页盖层出现
 * （与模组首页页面同一套模式：盖住墙，顶部自带头，页头让出 32px 标题栏拖拽区）。
 * nav 由 bravais 传入：组页签条 + 切回其它组的方法。
 */
export type DeskNavGroup = { key: string; label: string; active: boolean; disabled?: boolean };

export type DeskNav = {
    groups: readonly DeskNavGroup[];
    onSelect(key: LibraryHomeTabKey): void;
};

/**
 * 探索台主面板。占满首页内容区；父级负责外层 chrome（页签条、返回等），这里只画内容。
 * nav 缺省（网格 / TUI）：宿主的页签条在外面，直接画内容。
 */
export default function DeskPanel({ className = '', nav }: { className?: string; nav?: DeskNav }) {
    const [platform, setPlatform] = useState<DeskPlatformId>('netease');
    const [section, setSection] = useState(0);

    const current = PLATFORMS.find(item => item.id === platform) ?? PLATFORMS[0];

    return (
        <div
            className={`flex h-full w-full min-w-0 flex-col overflow-hidden ${className || ''}`}
            // 盖层模式（bravais）必须不透明：下面还垫着 3D 墙，透出去会花。
            style={nav ? { background: 'var(--bg-color)' } : undefined}
        >
            {nav && (
                <header className="flex shrink-0 items-center gap-2 px-4 pb-2 pt-9">
                    <nav className="flex flex-wrap items-center gap-1" aria-label="首页分组">
                        {nav.groups.map(group => (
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
            {/* 左栏：平台选择 */}
            <aside className="flex w-52 min-w-44 shrink-0 flex-col gap-4 border-r border-black/10 px-3.5 py-5 dark:border-white/10">
                <div className="px-1.5">
                    <p className="text-[15px] font-semibold tracking-tight">探索台</p>
                    <p className="text-[10.5px] opacity-50">自建页面 · 骨架</p>
                </div>
                <div className="flex flex-col gap-0.5" role="tablist" aria-label="探索台平台">
                    {PLATFORMS.map(item => {
                        const active = item.id === platform;
                        return (
                            <button
                                key={item.id}
                                type="button"
                                role="tab"
                                aria-selected={active}
                                onClick={() => setPlatform(item.id)}
                                className={`flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-left transition-colors ${
                                    active ? 'bg-black/10 dark:bg-white/12' : 'hover:bg-black/5 dark:hover:bg-white/8'
                                }`}
                            >
                                <span
                                    className="grid size-6 shrink-0 place-items-center rounded-md text-[10px] font-semibold text-white"
                                    style={{ background: item.tint }}
                                >
                                    {item.label.slice(0, 1)}
                                </span>
                                <span className="min-w-0">
                                    <span className="block text-[12.5px] font-medium leading-tight">{item.label}</span>
                                    <span className="block truncate text-[10px] leading-tight opacity-50">{item.hint}</span>
                                </span>
                            </button>
                        );
                    })}
                </div>
                <p className="mt-auto px-1.5 text-[10.5px] leading-relaxed opacity-50">
                    这里替代原先的平台探索页：同一个入口，数据由页面自己取。
                </p>
            </aside>

            {/* 右侧：当前平台的内容区 */}
            <main className="flex min-w-0 flex-1 flex-col overflow-y-auto px-6 py-5">
                <div className="flex flex-wrap items-baseline gap-2.5">
                    <h2 className="text-[19px] font-semibold tracking-tight">{current.label}</h2>
                    <p className="text-[11px] opacity-50">{current.hint} · 待接入</p>
                </div>

                <div className="mt-3.5 mb-4 flex gap-1" role="tablist" aria-label="探索台区块">
                    {SECTIONS.map((label, index) => (
                        <button
                            key={label}
                            type="button"
                            role="tab"
                            aria-selected={index === section}
                            onClick={() => setSection(index)}
                            className={`rounded-full border px-3 py-1 text-[12px] transition-colors ${
                                index === section
                                    ? 'border-black/20 bg-black/8 dark:border-white/25 dark:bg-white/10'
                                    : 'border-transparent opacity-60 hover:opacity-90'
                            }`}
                        >
                            {label}
                        </button>
                    ))}
                </div>

                {/* 占位卡片：告诉眼睛这里是内容区，同时不假装有数据 */}
                <div className="grid grid-cols-[repeat(auto-fill,minmax(148px,1fr))] gap-3.5">
                    {Array.from({ length: PLACEHOLDER_CARDS }, (_, index) => (
                        <div key={`${platform}-${section}-${index}`} className="flex flex-col gap-2">
                            <div className="grid aspect-square place-items-center rounded-xl bg-black/6 dark:bg-white/6">
                                <span className="text-[10.5px] opacity-45">待接入</span>
                            </div>
                            <div className="h-2 rounded bg-black/8 dark:bg-white/8" />
                            <div className="h-2 w-[46%] rounded bg-black/8 dark:bg-white/8" />
                        </div>
                    ))}
                </div>

                <div className="mt-6 rounded-xl border border-dashed border-black/20 px-5 py-4 text-[12px] leading-relaxed dark:border-white/25">
                    <p className="text-[12.5px] font-medium">骨架已就位，下一步接数据</p>
                    <ol className="mt-2 list-decimal space-y-1 pl-5 opacity-85">
                        <li>平台请求走主进程出网（自带凭据，不碰宿主登录态）</li>
                        <li>凭据存本机（accounts 结构与音乐管家对齐）</li>
                        <li>点歌交给在线播放 / 入队链路，歌词与主题照常生效</li>
                    </ol>
                </div>
            </main>
            </div>
        </div>
    );
}
