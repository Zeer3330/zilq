import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { RotateCcw, X } from 'lucide-react';
import qrcode from './vendor/qrcode.mjs';
import { useVideoBackgroundStore } from './videoBackgroundStore';

// src/videoBackground/MvLoginPanel.tsx
// 扫码登录 B 站：主进程申请二维码，这里把二维码画到自己 canvas 上，并每 2 秒轮询一次状态。
// 登录后 MV 才能拿到 1080P / 1080P60 / 4K。cookie 只由主进程用系统加密保存，这里拿不到它的值。

// vendor 里的 qrcode-generator 默认只带这几个编码表，UTF-8 那个要显式接上（URL 里有中文时才会用到）。
qrcode.stringToBytes = qrcode.stringToBytesFuncs['UTF-8'];

const POLL_MS = 2000;

/** 把二维码矩阵画到 canvas 上，四周留 4 个模块的静区。 */
const drawQr = (canvas: HTMLCanvasElement, text: string) => {
    const qr = qrcode(0, 'M');
    qr.addData(text);
    qr.make();
    const count = qr.getModuleCount();
    const quiet = 4;
    const scale = Math.max(2, Math.floor(240 / (count + quiet * 2)));
    const size = (count + quiet * 2) * scale;

    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, size, size);
    ctx.fillStyle = '#111111';
    for (let row = 0; row < count; row += 1) {
        for (let col = 0; col < count; col += 1) {
            if (!qr.isDark(row, col)) continue;
            ctx.fillRect((col + quiet) * scale, (row + quiet) * scale, scale, scale);
        }
    }
};

type LoginState = 'idle' | 'loading' | 'waiting' | 'scanned' | 'error' | 'expired';

const MvLoginPanel: React.FC = () => {
    const { t } = useTranslation();
    const open = useVideoBackgroundStore(s => s.loginOpen);
    const setOpen = useVideoBackgroundStore(s => s.setLoginOpen);
    const account = useVideoBackgroundStore(s => s.account);
    const refreshAccount = useVideoBackgroundStore(s => s.refreshAccount);
    const saveCookie = useVideoBackgroundStore(s => s.saveCookie);
    const logout = useVideoBackgroundStore(s => s.logout);

    const canvasRef = useRef<HTMLCanvasElement | null>(null);
    const [state, setState] = useState<LoginState>('idle');
    const [message, setMessage] = useState('');
    const [cookieText, setCookieText] = useState('');
    const [saving, setSaving] = useState(false);
    const generationRef = useRef(0);

    const loadQr = useCallback(async () => {
        const api = window.electron?.videoBackground;
        if (!api) {
            setState('error');
            setMessage(t('videoBackground.loginNoBridge'));
            return;
        }
        const generation = ++generationRef.current;
        setState('loading');
        setMessage('');
        try {
            const result = await api.qr();
            if (generation !== generationRef.current) return;
            if (!result.ok || !result.url) {
                setState('error');
                setMessage(result.error || t('videoBackground.loginQrFailed'));
                return;
            }
            if (canvasRef.current) drawQr(canvasRef.current, result.url);
            setState('waiting');

            // 轮询到确认、过期或出错为止；每次重开面板/换一张都会换 generation，旧的自己停。
            const poll = async () => {
                if (generation !== generationRef.current) return;
                try {
                    const polled = await api.qrPoll(result.key);
                    if (generation !== generationRef.current) return;
                    if (polled.state === 'confirmed') {
                        setState('idle');
                        await refreshAccount();
                        setOpen(false);
                        return;
                    }
                    if (polled.state === 'expired') {
                        setState('expired');
                        return;
                    }
                    if (polled.state === 'error') {
                        setState('error');
                        setMessage(polled.message || '');
                        return;
                    }
                    if (polled.state === 'scanned') setState('scanned');
                    window.setTimeout(() => void poll(), POLL_MS);
                } catch (error) {
                    if (generation !== generationRef.current) return;
                    console.warn('[视频背景] 轮询登录状态失败', error);
                    setState('error');
                    setMessage('');
                }
            };
            window.setTimeout(() => void poll(), POLL_MS);
        } catch (error) {
            if (generation !== generationRef.current) return;
            console.warn('[视频背景] 申请登录二维码失败', error);
            setState('error');
            setMessage('');
        }
    }, [refreshAccount, setOpen, t]);

    useEffect(() => {
        if (!open) {
            generationRef.current += 1;
            setState('idle');
            setMessage('');
            setCookieText('');
            return;
        }
        void refreshAccount();
        void loadQr();
        const onKey = (event: KeyboardEvent) => {
            if (event.key === 'Escape') setOpen(false);
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [open, loadQr, refreshAccount, setOpen]);

    if (!open) return null;

    const statusText = state === 'scanned'
        ? t('videoBackground.loginScanned')
        : state === 'expired'
            ? t('videoBackground.loginExpired')
            : state === 'error'
                ? (message || t('videoBackground.loginQrFailed'))
                : state === 'loading'
                    ? t('videoBackground.loginLoading')
                    : t('videoBackground.loginWaiting');

    const submitCookie = async () => {
        const value = cookieText.trim();
        if (!value) return;
        setSaving(true);
        try {
            await saveCookie(value);
            setCookieText('');
            setOpen(false);
        } finally {
            setSaving(false);
        }
    };

    return (
        <div
            className="fixed inset-0 z-[120] flex items-center justify-center bg-black/60 p-6 backdrop-blur-sm"
            onPointerDown={event => {
                if (event.target === event.currentTarget) setOpen(false);
            }}
        >
            <div className="w-[min(380px,92vw)] rounded-2xl border border-white/12 bg-[#14151a] p-5 text-white shadow-[0_28px_80px_rgba(0,0,0,0.6)]">
                <div className="flex items-start justify-between gap-3">
                    <div>
                        <div className="text-sm font-medium">{t('videoBackground.loginTitle')}</div>
                        <div className="mt-1 text-[11.5px] leading-relaxed text-white/50">{t('videoBackground.loginHint')}</div>
                    </div>
                    <button
                        type="button"
                        className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-white/60 hover:bg-white/10 hover:text-white"
                        onClick={() => setOpen(false)}
                        aria-label={t('videoBackground.loginClose')}
                    >
                        <X size={15} />
                    </button>
                </div>

                {account?.loggedIn ? (
                    <div className="mt-4 rounded-xl border border-emerald-400/25 bg-emerald-400/10 px-3 py-3 text-[12.5px]">
                        <div className="text-emerald-200">{t('videoBackground.loginAs', { name: account.uname || '—' })}</div>
                        <div className="mt-1 text-[11.5px] text-emerald-200/70">
                            {account.vip ? t('videoBackground.loginVip') : t('videoBackground.loginNormal')}
                        </div>
                        <button
                            type="button"
                            className="mt-3 rounded-lg border border-white/15 px-2.5 py-1 text-[11.5px] text-white/75 hover:bg-white/10 hover:text-white"
                            onClick={() => void logout()}
                        >
                            {t('videoBackground.loginLogout')}
                        </button>
                    </div>
                ) : (
                    <>
                        <div className="mx-auto mt-4 w-[236px] rounded-lg bg-white p-2">
                            <canvas ref={canvasRef} className="block h-[220px] w-[220px]" />
                        </div>
                        <div className="mt-3 min-h-[20px] text-center text-[12px] text-white/65">{statusText}</div>
                        <div className="mt-3 flex justify-center gap-2">
                            <button
                                type="button"
                                className="flex items-center gap-1.5 rounded-lg border border-white/15 px-3 py-1.5 text-[12px] text-white/80 hover:bg-white/10 hover:text-white"
                                onClick={() => void loadQr()}
                            >
                                <RotateCcw size={12} />
                                {t('videoBackground.loginRefresh')}
                            </button>
                        </div>
                    </>
                )}

                <div className="mt-5 border-t border-white/10 pt-3">
                    <div className="text-[11.5px] text-white/45">{t('videoBackground.loginPasteHint')}</div>
                    <div className="mt-2 flex items-center gap-2">
                        <input
                            value={cookieText}
                            onChange={event => setCookieText(event.target.value)}
                            placeholder="SESSDATA=...; bili_jct=...; DedeUserID=..."
                            spellCheck={false}
                            className="min-w-0 flex-1 rounded-lg border border-white/12 bg-white/5 px-2.5 py-1.5 text-[11.5px] text-white outline-none placeholder:text-white/30 focus:border-white/30"
                        />
                        <button
                            type="button"
                            className="shrink-0 rounded-lg border border-white/15 px-2.5 py-1.5 text-[11.5px] text-white/75 hover:bg-white/10 hover:text-white disabled:opacity-40"
                            onClick={() => void submitCookie()}
                            disabled={saving || !cookieText.trim()}
                        >
                            {t('videoBackground.loginSaveCookie')}
                        </button>
                    </div>
                </div>
            </div>
        </div>
    );
};

export default MvLoginPanel;
