// src/mobile/phoneLogin.ts
// 手机号登录（网易云）：壳里的原生表单收手机号和验证码，这里走本机 API 完成登录，
// 拿到 cookie 后写进音源自己的页面存储——和网页登录落的是同一处，登录后走同一条重读账号的路径。
// 只在 `--mode mobile` 的构建里安装；桌面不做任何改动。

import { foliumPageStoreKey } from '@/mods/folium/registries/sourcePageStore';
import { setStoredString } from '@/stores/storagePrimitives';
import { omni } from '@/services/onlineMusic/omni';

type PhoneLoginResult = { ok: true; nickname?: string | null } | { ok: false; error: string };

/** 网易云的本机 API 端口由音源主入口报（rpc status），和播放、搜索用的是同一个服务。 */
const neteaseApiBase = async (): Promise<string> => {
    const answer = await window.electron?.mods?.invokeModRpc?.('netease', 'status', [])
        .catch(() => null);
    const port = (answer as { result?: { port?: number } } | null)?.result?.port;
    if (!port) throw new Error('网易云的后端还没起来（宿主没连上？）');
    return `http://127.0.0.1:${port}`;
};

const readJson = async (response: Response): Promise<Record<string, unknown>> => {
    try {
        return (await response.json()) as Record<string, unknown>;
    } catch {
        return {};
    }
};

const messageOf = (body: Record<string, unknown>, fallback: string): string => (
    String(body.message ?? body.msg ?? body.error ?? fallback)
);

/** 发验证码。返回 true 表示平台已发出（错误按 message 抛出来，UI 直接显示）。 */
const sendCode = async (phone: string): Promise<PhoneLoginResult> => {
    const digits = String(phone ?? '').replace(/\D/g, '');
    if (!/^1\d{10}$/.test(digits)) return { ok: false, error: '手机号要 11 位' };
    try {
        const base = await neteaseApiBase();
        const body = await readJson(await fetch(`${base}/captcha/sent?phone=${digits}`));
        if (Number(body.code) === 200) return { ok: true };
        return { ok: false, error: messageOf(body, `发送失败（${String(body.code ?? '?')}）`) };
    } catch (error) {
        return { ok: false, error: String((error as Error)?.message ?? error) };
    }
};

/** 验证码登录。成功后写 cookie 并重读账号，和网页登录落点一致。 */
const login = async (phone: string, captcha: string): Promise<PhoneLoginResult> => {
    const digits = String(phone ?? '').replace(/\D/g, '');
    const code = String(captcha ?? '').replace(/\D/g, '');
    if (!/^1\d{10}$/.test(digits)) return { ok: false, error: '手机号要 11 位' };
    if (!/^\d{4,6}$/.test(code)) return { ok: false, error: '验证码位数不对' };
    try {
        const base = await neteaseApiBase();
        const body = await readJson(await fetch(`${base}/login/cellphone?phone=${digits}&captcha=${code}`));
        if (Number(body.code) !== 200) {
            return { ok: false, error: messageOf(body, `登录失败（${String(body.code ?? '?')}）`) };
        }
        const cookie = String(body.cookie ?? '');
        if (!cookie.includes('MUSIC_U=')) return { ok: false, error: '登录成功但没拿到 MUSIC_U' };
        setStoredString(foliumPageStoreKey('netease', 'cookie'), cookie);
        await omni.readAccount('netease', 'sign-in').catch((error: unknown) => {
            console.warn('[mobilePhoneLogin] 写入 cookie 后重读账号失败', error);
        });
        const profile = body.profile as { nickname?: string } | undefined;
        console.log('[mobilePhoneLogin] 网易云手机号登录成功');
        return { ok: true, nickname: profile?.nickname ?? null };
    } catch (error) {
        return { ok: false, error: String((error as Error)?.message ?? error) };
    }
};

declare global {
    interface Window {
        /** 壳的原生表单调用：`window.__zilqPhoneLogin.sendCode('13800000000')`。 */
        __zilqPhoneLogin?: {
            sendCode: (phone: string) => Promise<PhoneLoginResult>;
            login: (phone: string, captcha: string) => Promise<PhoneLoginResult>;
        };
    }
}

/** 装到 window 上：桌面构建不会走到这里。 */
export const installPhoneLoginBridge = () => {
    window.__zilqPhoneLogin = { sendCode, login };
};
