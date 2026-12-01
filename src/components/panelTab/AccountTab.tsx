import React, { useEffect, useState } from 'react';
import { LogOut, RefreshCw, Crown, User as UserIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { AudioQualityPreference } from '../../types/onlineMusic';
import type { LibraryAccountController, LibraryAccountSnapshot } from '../../library/core/account/account.contract';
import { useLibraryAccountProviders, useLibraryAccountSelector } from '../../library/core/account/useLibraryAccount';
import { canLogoutProvider } from '../../library/core/account/accountRules';
import { omni } from '../../services/onlineMusic/omni';
import { providerDisplayName } from '../../i18n/providerName';
import { openLoginWindow } from '../login/loginWindowStore';
import { PlatformMark } from '../login/PlatformMark';
import { Select } from '../modal/settings/kit';
import { useKitReducedMotion } from '../modal/settings/kit/motion';
import { GroupLine } from './shell/GroupLine';
import { PanelButton } from './shell/PanelButton';
import { PanelIconButton } from './shell/PanelIconButton';
import { PanelRow } from './shell/PanelRow';
import { shortAccountId } from '../../utils/accountIdDisplay';
import { PlaybackSignalPathButton } from '../hifi/PlaybackSignalPathButton';
import { getAudioCarrier, getOnlineProviderIdForSong, isAudioFromProvider } from '../../utils/appPlaybackGuards';
import type { SongResult } from '../../types';
import { useLxCarrierAudio, LX_QUALITY_LEVELS } from './useLxCarrierAudio';

// src/components/panelTab/AccountTab.tsx
// The panel's account tab: who is signed in on the active platform (or that nobody is, or that the
// sign-in ran out, with the way to the home page and its sign-in window), the default audio quality as one row with a pick list, and the
// button that syncs the account's data. The platform, its account and the sign-out come from the
// account controller (library/core/account/providerAccountController.service.ts), which asks first.

interface AccountTabProps {
    /** 在线账户 controller：当前平台、它的账号与登出都经它（与登录窗口同一条路）。 */
    accountController: LibraryAccountController;
    /** 当前播放的歌：判断音频实际由哪个音源出声，决定音质档位与换档走哪条链路。 */
    currentSong: SongResult | null;
    audioQuality: AudioQualityPreference;
    /** 在线歌换档：用新音质重新取址并续播；resolve 的是实际落到的那一档，没换成是 null。 */
    onOnlineQualityChange: (quality: AudioQualityPreference) => Promise<AudioQualityPreference | null>;
    onSyncData: () => void;
    isSyncing: boolean;
    onNavigateHome: () => void;
}

const AUDIO_QUALITY_OPTIONS: Array<{
    value: AudioQualityPreference;
    labelKey: string;
}> = [
    { value: 'standard', labelKey: 'account.qualityStandard' },
    { value: 'high', labelKey: 'account.qualityExhigh' },
    { value: 'ultra', labelKey: 'account.qualityUltra' },
    { value: 'lossless', labelKey: 'account.qualityLossless' },
    { value: 'hires', labelKey: 'account.qualityHires' },
];

// 洛雪能出的四档（宿主口径）：这是音源的固定能力，不是某首歌的实测结果。
// 以前按每首歌的实测档位画列表，列表就得等后台补档异步长出来——切一次档就读到一张没补完的表，
// 下拉缩成一档再慢慢长回去。现在列表不随歌变，实际出不了的档由 main 退档，落在这里点亮的档位上。
const LX_FALLBACK_QUALITIES: AudioQualityPreference[] = [...LX_QUALITY_LEVELS];

const selectLogoutPending = (snapshot: LibraryAccountSnapshot) => snapshot.logout.status === 'pending';

const AccountTab: React.FC<AccountTabProps> = ({
    accountController,
    currentSong,
    audioQuality,
    onOnlineQualityChange,
    onSyncData,
    isSyncing,
    onNavigateHome,
}) => {
    const { t } = useTranslation();
    const reduced = useKitReducedMotion();
    // 声音是否出自洛雪：歌本身就是洛雪音源（搜索页直接播），或别的平台的歌换源到洛雪载体。
    // 两种情况身份/收藏/队列都按原歌，只有音频字节来自洛雪。音质页仍按官方源呈现（账号区、
    // 同步按钮都在），只在「实际出声方」这一层把档位换成洛雪四档、把换档交给立即续播链路。
    const viaLx = isAudioFromProvider(currentSong, 'lxmusic');
    // 当前这首歌在洛雪侧的载体 id：音质页据此在 main 的「最近几首」里挑本歌的记录。
    // 预取会替下一首提前取址，不按 id 挑就会读到别人的档位。
    const carrierId = String((getAudioCarrier(currentSong) ?? currentSong)?.id ?? '');
    const { info: lxAudio, refresh: refreshLxAudio } = useLxCarrierAudio(viaLx, carrierId);
    // 账号区按「当前歌的身份方」显示：包装过的洛雪歌已经是那一家的身份，账号、图标、登出都要跟它走。
    // 未包装的洛雪歌身份仍是 lxmusic（账户系统里没有这个平台），此时回到选中的平台——那正是它平台标签
    // 相等、不需要包装的情形。没有歌时同理。
    const { providers, activeProviderId } = useLibraryAccountProviders(accountController);
    const songProviderId = getOnlineProviderIdForSong(currentSong);
    const shownProviderId = songProviderId && songProviderId !== 'lxmusic' ? songProviderId : activeProviderId;
    const activeSummary = providers.find(provider => provider.providerId === shownProviderId);
    const activeUser = activeSummary?.user || null;
    // 登出按钮只在 controller 会接受时可用（账号已经显示、平台却还没确认登录着的那一会儿不可用），登出进行中同样不可用。
    const logoutPending = useLibraryAccountSelector(accountController, selectLogoutPending);
    const canLogout = !logoutPending && canLogoutProvider(activeSummary);
    // 正在切的那一档：从点下去到新地址落地这几秒里，下拉先点亮它。
    // before 是点下去那一刻点亮的档：洛雪那边据此判断「换档落地了没有」（落地可能是选的那档，
    // 也可能是退到更低的一档）；别的音源没有可读的实测档，换档失败时就落回这一档。
    const [pendingQuality, setPendingQuality] = useState<{ value: AudioQualityPreference; before: AudioQualityPreference } | null>(null);
    // 上一次换档实际落到的那一档：音源可能只给到更低的一档（酷狗静默降档、洛雪 main 退档），
    // 点亮它才不谎报。换歌就清掉，不把上一首的结果带过来。
    const [landedQuality, setLandedQuality] = useState<AudioQualityPreference | null>(null);
    const songKey = String(currentSong?.id ?? '');
    useEffect(() => {
        setPendingQuality(null);
        setLandedQuality(null);
    }, [songKey]);
    useEffect(() => {
        if (!pendingQuality) return;
        // 洛雪侧能读到实际档（main 报回的 lastAudio）：它一换，切档就落地了，点亮交回给实测结果。
        if (viaLx && lxAudio && lxAudio.quality !== pendingQuality.before) { setPendingQuality(null); return; }
        // 兜底 8 秒：切档失败、或实测结果没变，也不会一直点着一个没生效的档。
        const timer = setTimeout(() => setPendingQuality(null), 8000);
        return () => clearTimeout(timer);
    }, [pendingQuality, lxAudio, viaLx]);
    // 档位按「实际出声方」取：洛雪出声时它能出的只有四档（无 ultra），照搬身份方会列出选了也出不了的档。
    // 洛雪这四档是音源的固定能力，不跟着某一首歌的实测结果变——列表因此从不缩水，也就没有
    // 「切一次档又变回一档、再慢慢长回来」这回事。
    const qualityLevels = viaLx
        ? LX_FALLBACK_QUALITIES
        : omni.getAudioQualityLevels(shownProviderId);
    const qualityOptions = AUDIO_QUALITY_OPTIONS.filter(option => qualityLevels.includes(option.value));
    // 点亮哪一档，按这个顺序：
    //   正在切的那一档 →（洛雪）实际出声的那一档 /（别的音源）上一次换档落到的档 → 存的偏好。
    //   - 切档取址这几秒里显示的还是旧档，不认「刚选的那档」会像点了没反应；
    //   - 切完之后要认实际出声的档：这首歌出不了选的那一档时会退档，继续点亮偏好会把
    //     「其实放的是 320k」说成 Hi-Res。
    const litQuality = pendingQuality?.value
        ?? (viaLx ? (lxAudio?.quality ?? audioQuality) : (landedQuality ?? omni.resolveAudioQuality(shownProviderId, audioQuality)));
    // A provider whose sound the preference does not choose now (its own player has its own setting) says where it is set.
    // 洛雪出声时下拉是宿主自己的档，没有「去别处设置」这一说。
    const qualityNoticeKey = viaLx ? null : omni.audioQualityNoticeKey(shownProviderId);

    const handleLogout = () => accountController.logout(shownProviderId);
    // The sign-in of the platform in use ran out: the account has left, and the row says so.
    const ranOut = !activeUser && activeSummary?.error === 'auth-required';
    // To the home page, with the sign-in window open there: on that platform when its sign-in ran out.
    const signInOnHome = () => {
        openLoginWindow(ranOut ? shownProviderId : null);
        onNavigateHome();
    };

    // 换档：所有在线歌都走「立即重取址 + 原位续播」（App 的控制器按实际出声方取址）。
    // 本地/其他来源的歌没有立即换档这回事，只存偏好、下一首生效。
    const handleQualityChange = (quality: AudioQualityPreference) => {
        setPendingQuality({ value: quality, before: litQuality });
        void onOnlineQualityChange(quality)
            .then(async landed => {
                // 换成 → 点亮实际落到的档；没换成 → 落回点之前那一档（旧档还在放，别谎报新档）。
                setLandedQuality(landed ?? litQuality);
                if (viaLx) await refreshLxAudio();
            })
            .catch(() => setLandedQuality(litQuality))
            .finally(() => setPendingQuality(null));
    };

    return (
        <div>
            {activeUser ? (
                <div className="flex min-h-14 items-center gap-3 py-1 pl-1">
                    <span className="relative shrink-0">
                        {activeUser.avatarUrl ? (
                            <img
                                src={activeUser.avatarUrl.replace('http:', 'https:')}
                                className="h-10 w-10 rounded-full bg-[var(--st-fill)] object-cover"
                                alt={activeUser.nickname}
                            />
                        ) : (
                            <span className="grid h-10 w-10 place-items-center rounded-full bg-[var(--st-fill)] text-[color:var(--st-t3)]">
                                <UserIcon size={18} />
                            </span>
                        )}
                        {/* The platform's mark, on the corner of the picture. */}
                        <span className="absolute -bottom-[3px] -right-[3px] inline-flex rounded-full shadow-[0_0_0_2px_var(--st-win)]">
                            <PlatformMark providerId={shownProviderId} size={16} />
                        </span>
                    </span>
                    <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5 text-sm font-semibold leading-5">
                            <span className="truncate">{activeUser.nickname}</span>
                            {Boolean(activeUser.vipType && activeUser.vipType !== 0) && (
                                <Crown size={14} className="shrink-0 text-[color:var(--st-warn)]" />
                            )}
                        </div>
                        <div className="truncate text-xs leading-[18px] text-[color:var(--st-t2)]">
                            {activeSummary ? providerDisplayName(t, activeSummary, shownProviderId) : shownProviderId} · ID: {shortAccountId(String(activeUser.id))}
                        </div>
                    </div>
                    <PanelIconButton label={t('account.logout')} disabled={!canLogout} onClick={() => void handleLogout()}>
                        <LogOut size={17} />
                    </PanelIconButton>
                </div>
            ) : (
                <PanelRow label={ranOut ? t('status.loginExpired') : t('account.guestMode')}>
                    <PanelButton onClick={signInOnHome}>{t('account.loginOnHome')}</PanelButton>
                </PanelRow>
            )}

            <GroupLine />

            {/* Provider-independent audio quality preference; each online provider maps these semantic presets. */}
            <PanelRow label={t('account.audioQuality')}>
                {qualityNoticeKey ? (
                    <span className="text-right text-xs leading-[18px] text-[color:var(--st-t2)]">{t(qualityNoticeKey)}</span>
                ) : (
                    <Select
                        name={t('account.audioQuality')}
                        // The panel sits at the bottom of the window: a list that opens down covers the tab row.
                        preferAbove
                        value={litQuality}
                        options={qualityOptions.map(option => ({ value: option.value, label: t(option.labelKey) }))}
                        // (The lit level is where the stored preference already stands on this provider: choosing it
                        // changes nothing here, and must not lower what is stored for the other providers.)
                        onChange={(quality) => { if (quality !== litQuality) handleQualityChange(quality); }}
                    />
                )}
            </PanelRow>

            <PlaybackSignalPathButton />

            {activeUser && (
                <div className="flex px-1 py-2">
                    <PanelButton grow disabled={isSyncing} onClick={onSyncData}>
                        <RefreshCw size={14} className={isSyncing && !reduced ? 'animate-spin' : undefined} />
                        {isSyncing ? t('account.syncing') : t('account.syncData')}
                    </PanelButton>
                </div>
            )}
        </div>
    );
};

export default AccountTab;
