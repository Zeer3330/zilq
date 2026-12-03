// src/mobile/nativeLogin.ts
// 手机壳的原生登录回传：壳里开一个 WebView 打开平台网页登录，登录完成后把 cookie 交回页面，
// 这里负责写进音源自己的页面存储并重读一次账号。
// 只在 `--mode mobile` 的构建里安装；桌面不做任何改动，也不改变登录窗口原有的扫码流程。

import { foliumPageStoreKey } from '@/mods/folium/registries/sourcePageStore';
import { setStoredString } from '@/stores/storagePrimitives';
import { omni } from '@/services/onlineMusic/omni';
import type { OmniProviderId } from '@/types/onlineMusic';

/** 壳能回传凭据的平台。cookie 存在渲染层的只有网易云：另外两家的会话由 provider 自己加密存。 */
const COOKIE_PLATFORMS = new Set<OmniProviderId>(['netease']);

type LoginResult = { ok: true } | { ok: false; error: string };

/** 壳调用的入口：cookie 是整段 `k=v; k=v` 文本，服务端已经确认登录成功。 */
const applyCookie = async (providerId: string, cookie: string): Promise<LoginResult> => {
    const provider = providerId as OmniProviderId;
    if (!COOKIE_PLATFORMS.has(provider)) {
        return { ok: false, error: `native-login-unsupported:${providerId}` };
    }
    const text = String(cookie ?? '').trim();
    if (!text) return { ok: false, error: 'native-login-empty-cookie' };
    // 服务端确认过的登录才走到这里（壳在读到 MUSIC_U 之后才回传），所以这一处可以直接写。
    setStoredString(foliumPageStoreKey(provider, 'cookie'), text);
    try {
        await omni.readAccount(provider, 'sign-in');
    } catch (error) {
        // 写进去了但重读失败：cookie 是对的，下一次读会补上。
        console.warn('[mobileNativeLogin] 写入 cookie 后重读账号失败', error);
    }
    console.log(`[mobileNativeLogin] ${provider} 的登录 cookie 已写入页面存储`);
    return { ok: true };
};

declare global {
    interface Window {
        /** 壳在登录 WebView 完成后调用：`window.__zilqLoginResult(providerId, cookie)`。 */
        __zilqLoginResult?: (providerId: string, cookie: string) => Promise<LoginResult>;
    }
}

/** 装到 window 上：桌面构建不会走到这里。 */
export const installNativeLoginBridge = () => {
    window.__zilqLoginResult = applyCookie;
};
