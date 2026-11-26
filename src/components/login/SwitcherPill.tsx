import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ChevronRight } from 'lucide-react';
import { AnimatePresence, motion, useMotionValueEvent } from 'framer-motion';
import { useTranslation } from 'react-i18next';
import { providerDisplayName } from '../../i18n/providerName';
import { playerBottomBarLiveOffset } from '../../stores/motionSignals';
import type { OnlineProviderId } from '../../types/onlineMusic';
import type { LibraryAccountController } from '../../library/core/account/account.contract';
import { useLibraryAccountProviders } from '../../library/core/account/useLibraryAccount';
import { PLAYER_BOTTOM_BAR_BASE_OFFSET_PX, resolvePlayerBottomComponentBottomPx } from '../../utils/playerBottomBarLayout';
import { Tooltip } from '../modal/settings/kit';
import { settingsTokens, useSettingsKitTheme } from '../modal/settings/kit/kitTheme';
import { kitMotionTokens, kitTransition, useKitReducedMotion } from '../modal/settings/kit/motion';
import { openLoginWindow, useLoginWindowStore } from './loginWindowStore';
import { AccountPicture, PlatformMark } from './PlatformMark';
import { orderRows, pillProvider, pillSeenNext, rowStatus, type PillSeen } from './platformRows';

// src/components/login/SwitcherPill.tsx
// 主页右下角：正在用的账号的头像（角上是平台记号）与返回播放器的箭头是两个分开的控件。
// 指针停在头像上时，其余已登录平台的头像从它后面向上滚出：
// 每个头像右下角也带各自的平台记号。点一个直接切过去并进入该平台的探索页；点头像本身仍打开当前平台的
// 登录窗口。换了平台或者登录之后，平台的名字在头像旁边展开，停 1.8 秒再收回去。

/** 名字展开着的时间。 */
const LABEL_STAYS_MS = 1800;

type SwitcherPillProps = {
    /** 平台和它们的账号来自账户 controller。 */
    account: LibraryAccountController;
    onBackToPlayer: () => void;
    /** 选完平台后由宿主切到探索页签并回首页。 */
    onOpenExploreTab?: () => void;
};

const SwitcherPill: React.FC<SwitcherPillProps> = ({ account, onBackToPlayer, onOpenExploreTab }) => {
    const { t } = useTranslation();
    const { providers, activeProviderId } = useLibraryAccountProviders(account);
    const { isDaylight, theme } = useSettingsKitTheme();
    const reduced = useKitReducedMotion();
    const rootRef = useRef<HTMLDivElement>(null);
    const baseBottomPxRef = useRef(16);
    const provider = pillProvider(providers, activeProviderId);
    const status = provider ? rowStatus(provider) : 'signed-out';
    const [expanded, setExpanded] = useState(false);
    // 头像上方滚出的是「其他已登录平台」的头像：正在用的那一个不重复列，没有账号可切的也不列。
    const otherProviders = useMemo(() => (
        orderRows(providers, activeProviderId)
            .filter(row => row.providerId !== provider?.providerId && rowStatus(row) === 'signed-in')
    ), [activeProviderId, provider?.providerId, providers]);

    /**
     * 默认高度保留原 CSS（`bottom-4 md:bottom-6`），只有真的产生抬升量时才写内联 bottom。
     *
     * 不是洁癖：把位置常驻交给 motion 的 style 会给这一层加上 will-change，元素被提升成
     * 独立合成层，文字栅格化随之改变 —— app.screenshot 的 local-library 基线能直接照出来。
     */
    const syncBottomOffset = useCallback((globalOffsetPx: number) => {
        const root = rootRef.current;
        if (!root) return;
        if (globalOffsetPx === PLAYER_BOTTOM_BAR_BASE_OFFSET_PX) {
            root.style.removeProperty('bottom');
            return;
        }
        root.style.bottom = `${resolvePlayerBottomComponentBottomPx(globalOffsetPx, baseBottomPxRef.current)}px`;
    }, []);

    useMotionValueEvent(playerBottomBarLiveOffset, 'change', syncBottomOffset);

    /** 先撤掉内联值量回 CSS 里的原始底距（断点会改它），再按当前抬升量重写。 */
    const measureAndSync = useCallback(() => {
        const root = rootRef.current;
        if (!root) return;
        root.style.removeProperty('bottom');
        const measured = Number.parseFloat(getComputedStyle(root).bottom);
        baseBottomPxRef.current = Number.isFinite(measured) ? measured : 16;
        syncBottomOffset(playerBottomBarLiveOffset.get());
    }, [syncBottomOffset]);

    /**
     * 用 callback ref 而不是挂载时的 layout effect：providers 还没到位时下面会 return null，
     * 那一次 effect 拿到的 ref 是空的，而它不会再跑第二遍 —— 切换器就会一直停在原位，
     * 底部其他组件却已经抬起来了。节点真正出现时才量，才不会有这个空窗。
     */
    const setRootNode = useCallback((node: HTMLDivElement | null) => {
        rootRef.current = node;
        if (node) {
            measureAndSync();
        }
    }, [measureAndSync]);

    // 断点跨过去时 CSS 里的原始底距会变，重量一次。
    useEffect(() => {
        window.addEventListener('resize', measureAndSync);
        return () => window.removeEventListener('resize', measureAndSync);
    }, [measureAndSync]);

    // 这里画的这个平台刚确认了一次登录、动画还没放完：头像要从窗口飞过来，落下之前这里先不画它，名字也等它
    // 落下再展开。正在登录的是别的平台时，这里什么都不变。
    const shownId = provider?.providerId;
    const landing = useLoginWindowStore(state => state.landing !== null && state.landing === shownId);

    // 换了平台，或者这个平台刚登录上：名字展开一会儿（规则在 pillSeenNext）。
    const signedIn = status === 'signed-in';
    const known = provider !== null && provider.status !== 'unknown';
    const previousRef = useRef<PillSeen>({ shownId, signedIn, known });
    const labelTimerRef = useRef<number | undefined>(undefined);
    const [showLabel, setShowLabel] = useState(false);
    useEffect(() => {
        const next = pillSeenNext(previousRef.current, { shownId, signedIn, known }, landing);
        previousRef.current = next.seen;
        if (!next.unfolds) return;
        setShowLabel(true);
        window.clearTimeout(labelTimerRef.current);
        labelTimerRef.current = window.setTimeout(() => setShowLabel(false), LABEL_STAYS_MS);
    }, [shownId, signedIn, known, landing]);
    useEffect(() => () => window.clearTimeout(labelTimerRef.current), []);

    // 已登录 / 无需账户的平台直接切过去并进探索页；还要登录的交给共用的登录窗口。
    const chooseProvider = (providerId: OnlineProviderId): void => {
        setExpanded(false);
        void account.selectProvider(providerId).then(result => {
            if (result.action === 'login') {
                openLoginWindow(result.providerId);
                return;
            }
            if (result.action === 'switch' && result.result.status === 'switched') {
                onOpenExploreTab?.();
            }
        });
    };

    if (!provider) return null;

    return (
        // 两枚控件底边对齐：头像列向上展开时整行变高，返回播放器仍贴着原来的底边，不会跟着上下跑。
        <div
            ref={setRootNode}
            data-testid="online-provider-switcher"
            className="pointer-events-auto absolute bottom-4 right-4 z-[100] flex items-end gap-2.5 text-[color:var(--st-t1)] md:bottom-6 md:right-6"
            style={{ ...settingsTokens(isDaylight, theme), ...kitMotionTokens(reduced), '--login-edge': 'var(--st-menu)' } as React.CSSProperties}
        >
            {/* 平台切换与返回播放器是两枚独立的控件：平台头像和它向上滚出的其他头像共用一块背景，
                返回播放器单独一枚；播放页里的控件不受这里影响。 */}
            <motion.div
                layout
                className="relative flex flex-col items-center overflow-hidden rounded-[28px] bg-[var(--st-menu)] p-1 text-[color:var(--st-t1)] shadow-lg md:p-2"
                transition={kitTransition('unfold', reduced)}
                onMouseEnter={() => setExpanded(true)}
                onMouseLeave={() => setExpanded(false)}
                onFocus={() => setExpanded(true)}
                onBlur={event => {
                    const next = event.relatedTarget;
                    if (!(next instanceof Node) || !event.currentTarget.contains(next)) setExpanded(false);
                }}
            >
                {/* 已登录平台的头像一列，从当前头像后面依次向上滚出。整列是这块的子节点，指针移进去不会
                    触发外层的 mouseleave；顺序仍是账户那一列的顺序（current 之后按登录状态排）。 */}
                <AnimatePresence initial={false}>
                    {expanded && otherProviders.length > 0 && (
                        <motion.div
                            data-testid="online-provider-menu"
                            className="w-full overflow-hidden"
                            initial={reduced ? false : { height: 0, opacity: 0 }}
                            animate={{ height: 'auto', opacity: 1 }}
                            exit={reduced ? undefined : { height: 0, opacity: 0 }}
                            transition={kitTransition('unfold', reduced)}
                        >
                            {/* 这列头像和下面当前头像之间的空当也留在这块里（内层的 pb），收起时它跟着高度
                                一起被裁掉，不会在最后剩一道空缝。 */}
                            <div className="flex w-full flex-col items-center gap-5 pb-5">
                                {otherProviders.map((row, index) => {
                                    const name = providerDisplayName(t, row);
                                    const rowState = rowStatus(row);
                                    return (
                                        <Tooltip key={row.providerId} text={name} className="inline-flex">
                                            <motion.button
                                                type="button"
                                                onClick={() => chooseProvider(row.providerId)}
                                                aria-label={name}
                                                initial={reduced ? false : { opacity: 0, y: 30, scale: 0.82 }}
                                                animate={{ opacity: 1, y: 0, scale: 1 }}
                                                exit={reduced ? undefined : { opacity: 0, y: 16, scale: 0.85 }}
                                                transition={{ ...kitTransition('unfold', reduced), delay: reduced ? 0 : index * 0.055 }}
                                                className="st-t-fast flex rounded-full transition-colors hover:bg-[var(--st-fill)]"
                                            >
                                                {rowState === 'signed-in' && row.user
                                                    ? <AccountPicture user={row.user} size={40} providerId={row.providerId} />
                                                    : <PlatformMark providerId={row.providerId} label={name} size={40} ranOut={rowState === 'ran-out'} />}
                                            </motion.button>
                                        </Tooltip>
                                    );
                                })}
                            </div>
                        </motion.div>
                    )}
                </AnimatePresence>
                <div className="flex w-full items-center justify-center">
                    <Tooltip text={t('home.switchOnlineProvider')} className="inline-flex">
                        <button
                            type="button"
                            onClick={event => {
                                setExpanded(false);
                                openLoginWindow(provider.providerId, event.currentTarget.querySelector('[data-login-pill]'));
                            }}
                            aria-label={t('home.switchOnlineProvider')}
                            className="st-t-fast flex h-10 min-w-10 items-center rounded-full transition-[color,background-color,transform] hover:bg-[var(--st-fill)] active:scale-[0.96]"
                        >
                            {/* 登录窗口从这里出来，登录成功后头像飞回这里（done/LoginDone.tsx 按这个属性找它，属性的值是这里画的平台）。 */}
                            <span data-login-pill={provider.providerId} className="inline-flex" style={landing && status === 'signed-in' ? { opacity: 0 } : undefined}>
                                {status === 'signed-in' && provider.user
                                    ? <AccountPicture user={provider.user} size={40} providerId={provider.providerId} />
                                    : <PlatformMark providerId={provider.providerId} label={providerDisplayName(t, provider)} size={40} ranOut={status === 'ran-out'} />}
                            </span>
                            <span className={`st-t-move overflow-hidden whitespace-nowrap text-xs font-semibold transition-[max-width,opacity,padding] ${showLabel || status === 'checking' ? 'max-w-[180px] pl-2.5 pr-3 opacity-100' : 'max-w-0 opacity-0'}`}>
                                {status === 'checking' ? t('login.rowChecking') : providerDisplayName(t, provider)}
                            </span>
                        </button>
                    </Tooltip>
                </div>
            </motion.div>
            <Tooltip text={t('home.backToPlayer')} className="hidden md:inline-flex">
                <span
                    data-testid="back-to-player-control"
                    className="flex items-center rounded-[28px] bg-[var(--st-menu)] p-1 text-[color:var(--st-t1)] shadow-lg md:p-2"
                >
                    <button
                        type="button"
                        onClick={onBackToPlayer}
                        aria-label={t('home.backToPlayer')}
                        className="st-t-fast flex h-10 w-10 items-center justify-center rounded-full transition-[color,background-color,transform] hover:bg-[var(--st-fill)] active:scale-[0.96]"
                    >
                        <ChevronRight size={21} />
                    </button>
                </span>
            </Tooltip>
        </div>
    );
};

export default SwitcherPill;
