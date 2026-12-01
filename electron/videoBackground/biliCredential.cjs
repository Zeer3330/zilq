'use strict';

const fs = require('node:fs');
const nodePath = require('node:path');

// electron/videoBackground/biliCredential.cjs
// B 站 cookie 的存取。用系统的 safeStorage 加密后落在应用数据目录，只在这一个文件里读写，
// 别的模块拿到的是 getCookie() 的字符串，不进日志、不进设置值、不进导出。

const FILE_NAME = 'bili-cookie.bin';

/**
 * @param {{app: import('electron').App, safeStorage: Electron.SafeStorage, log?: Function}} options
 */
const createBiliCredential = ({ app, safeStorage, log = () => {} }) => {
    const dirOf = () => nodePath.join(app.getPath('userData'), 'video-background');
    const fileOf = () => nodePath.join(dirOf(), FILE_NAME);

    // 加密不可用（Linux 没有 keyring 等）时只在内存里留着，不落明文。
    let memoryOnly = '';
    let cached = '';
    let cachedAt = 0;

    const canEncrypt = () => {
        try {
            return Boolean(safeStorage && safeStorage.isEncryptionAvailable());
        } catch {
            return false;
        }
    };

    const read = () => {
        if (canEncrypt()) {
            try {
                const raw = fs.readFileSync(fileOf());
                return String(safeStorage.decryptString(raw) || '');
            } catch {
                return memoryOnly;
            }
        }
        return memoryOnly;
    };

    /** 10 秒缓存，避免每首歌都读一次磁盘/解密。 */
    const getCookie = () => {
        if (cached && Date.now() - cachedAt < 10_000) return cached;
        cached = read();
        cachedAt = Date.now();
        return cached;
    };

    const has = () => Boolean(getCookie());

    const save = (cookie) => {
        const value = String(cookie || '').trim();
        cached = value;
        cachedAt = Date.now();
        if (!value) return { ok: true, persistent: canEncrypt() };

        if (!canEncrypt()) {
            memoryOnly = value;
            log('[videoBackground] 系统加密不可用，B 站登录态只保留到本次退出');
            return { ok: true, persistent: false };
        }
        fs.mkdirSync(dirOf(), { recursive: true });
        fs.writeFileSync(fileOf(), safeStorage.encryptString(value));
        return { ok: true, persistent: true };
    };

    const clear = () => {
        cached = '';
        cachedAt = Date.now();
        memoryOnly = '';
        try {
            fs.rmSync(fileOf(), { force: true });
        } catch {
            /* 文件不存在或删不掉，内存里已经清空 */
        }
        return { ok: true };
    };

    return { getCookie, has, save, clear };
};

module.exports = { createBiliCredential };
