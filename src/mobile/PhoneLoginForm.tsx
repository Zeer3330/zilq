// src/mobile/PhoneLoginForm.tsx
// 手机端登录窗里的「手机号登录」那一幅：只在移动构建里由 LoginScreen 挂上，桌面构建不会显示入口。
// 发码与登录走 src/mobile/phoneLogin.ts 装到 window 上的桥（它负责写 cookie 并重读账号）。
import React, { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '../components/modal/settings/kit/Button';
import { TextField } from '../components/modal/settings/kit/TextField';

type PhoneLoginResult = { ok: boolean; error?: string; nickname?: string | null };

export const PhoneLoginForm: React.FC<{
    /** 登录成功：关掉登录窗。 */
    onDone: () => void;
    /** 回到扫码那一幅。 */
    onBack: () => void;
}> = ({ onDone, onBack }) => {
    const { t } = useTranslation();
    const [phone, setPhone] = useState('');
    const [captcha, setCaptcha] = useState('');
    const [error, setError] = useState('');
    const [busy, setBusy] = useState(false);
    const [countdown, setCountdown] = useState(0);
    const mounted = useRef(true);

    useEffect(() => {
        mounted.current = true;
        return () => { mounted.current = false; };
    }, []);

    useEffect(() => {
        if (countdown <= 0) return undefined;
        const timer = window.setTimeout(() => setCountdown(value => Math.max(0, value - 1)), 1000);
        return () => window.clearTimeout(timer);
    }, [countdown]);

    const send = async () => {
        setBusy(true);
        setError('');
        try {
            const answer = await window.__zilqPhoneLogin?.sendCode(phone) as PhoneLoginResult | undefined;
            if (!mounted.current) return;
            if (answer?.ok) setCountdown(60);
            else setError(answer?.error ?? t('home.phoneLoginUnavailable'));
        } catch (caught) {
            if (mounted.current) setError(String((caught as Error)?.message ?? caught));
        } finally {
            if (mounted.current) setBusy(false);
        }
    };

    const submit = async () => {
        setBusy(true);
        setError('');
        try {
            const answer = await window.__zilqPhoneLogin?.login(phone, captcha) as PhoneLoginResult | undefined;
            if (!mounted.current) return;
            if (answer?.ok) onDone();
            else setError(answer?.error ?? t('home.phoneLoginUnavailable'));
        } catch (caught) {
            if (mounted.current) setError(String((caught as Error)?.message ?? caught));
        } finally {
            if (mounted.current) setBusy(false);
        }
    };

    const canSubmit = !busy && /^1\d{10}$/.test(phone.replace(/\D/g, '')) && /^\d{4,6}$/.test(captcha.replace(/\D/g, ''));
    const canSend = !busy && countdown === 0 && /^1\d{10}$/.test(phone.replace(/\D/g, ''));

    return (
        <div className="flex w-full flex-col gap-2">
            <p className="m-0 text-[12px] text-[color:var(--st-t2)]">{t('home.phoneLoginTip')}</p>
            <TextField value={phone} onChange={setPhone} placeholder={t('home.phoneNumber')} disabled={busy} />
            <div className="flex items-center gap-2">
                <TextField value={captcha} onChange={setCaptcha} placeholder={t('home.captcha')} disabled={busy} />
                <Button onClick={send} variant="quiet" disabled={!canSend}>
                    {countdown > 0 ? t('home.sendCodeAgain', { seconds: countdown }) : t('home.sendCode')}
                </Button>
            </div>
            {error && <p className="m-0 text-[12px] text-[color:var(--st-warn)]" role="alert">{error}</p>}
            <div className="flex items-center justify-end gap-2">
                <Button onClick={onBack} variant="quiet" disabled={busy}>{t('home.backToQr')}</Button>
                <Button onClick={submit} variant="primary" disabled={!canSubmit}>{t('home.phoneLoginSubmit')}</Button>
            </div>
        </div>
    );
};

export default PhoneLoginForm;
