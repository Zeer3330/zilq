'use strict';

const { createHash } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

// electron/modSystem/bundledModsSeed.cjs
// 随安装包附带的社区模组（build/bundled-mods → resources/bundled-mods）在首次启动时播种到
// userData/mods。走的是用户手动安装一模一样的路径：复制目录、写社区开关，不改发现逻辑也不改
// tier 判定——所以「社区代码需要开关」这条安全边界还在，只是这个安装包替用户按了那一次开关。
//
// 幂等：按目录名跳过已有的同 id，不覆盖用户改过的模组；stamp 记的是模组 id 清单的 hash，
// 以后版本增删了随包模组会再补一次。用户自己关掉社区开关后不会被重新打开。

/**
 * 随包目录 → 播种后的模组目录名。`.foo.disabled` 是用户在自己的模组目录里停用模组的手工写法：
 * 目录改名加点和后缀，mod.json 里的 id 不变。随包带着的却是用户改过、想给朋友用的版本，所以
 * 播种时按 id 还原成正常目录名——否则加载器把点目录当自己的记账目录跳过（这就是 b 站小窗没
 * 出现、重装后又回来的原因）。
 */
const targetNameOf = (entryName, sourceDir) => {
    if (!entryName.startsWith('.')) return entryName;
    const disabled = /^\.(.+)\.disabled$/.exec(entryName);
    if (!disabled) return null;
    try {
        const manifest = JSON.parse(fs.readFileSync(path.join(sourceDir, entryName, 'mod.json'), 'utf8'));
        return typeof manifest.id === 'string' && manifest.id ? manifest.id : null;
    } catch {
        return null;
    }
};

/** 模组 id 清单的指纹：内容变了不该重播（那可能覆盖用户的改动），增删才重播。 */
const fingerprintOf = (sourceDir) => {
    const ids = fs.readdirSync(sourceDir, { withFileTypes: true })
        .filter((entry) => entry.isDirectory())
        .map((entry) => targetNameOf(entry.name, sourceDir))
        .filter(Boolean)
        .sort();
    return createHash('sha256').update(ids.join('\n')).digest('hex');
};

/**
 * @param app Electron's app, for isPackaged and getPath.
 * @param store the main process's electron-store.
 * @param sourceDir where the installer put the bundled mods.
 * @param targetDir userData/mods, the same folder a manual install writes to.
 * @param stampKey store key holding the last seeded fingerprint.
 * @param communityKey the community-mods switch's store key.
 */
const createBundledModsSeeder = ({ app, store, sourceDir, targetDir, stampKey, communityKey }) => {
    const seed = () => {
        if (!app.isPackaged) return { seeded: 0, reason: 'dev' };
        if (!fs.existsSync(sourceDir)) return { seeded: 0, reason: 'no-source' };

        const fingerprint = fingerprintOf(sourceDir);
        const firstSeed = store.get(stampKey) === undefined;
        if (store.get(stampKey) === fingerprint) return { seeded: 0, reason: 'already' };

        try {
            fs.mkdirSync(targetDir, { recursive: true });
            let seeded = 0;
            for (const entry of fs.readdirSync(sourceDir, { withFileTypes: true })) {
                if (!entry.isDirectory()) continue;
                const name = targetNameOf(entry.name, sourceDir);
                if (!name) continue;
                const target = path.join(targetDir, name);
                if (fs.existsSync(target)) continue;
                fs.cpSync(path.join(sourceDir, entry.name), target, { recursive: true });
                seeded += 1;
            }
            store.set(stampKey, fingerprint);
            if (firstSeed) store.set(communityKey, true);
            console.info(`[Mods] bundled mods seeded: ${seeded} new, community ${firstSeed ? 'on' : 'left as it was'}`);
            return { seeded, firstSeed };
        } catch (error) {
            console.warn('[Mods] bundled mods seed failed', error);
            return { seeded: 0, reason: 'error' };
        }
    };

    return { seed };
};

module.exports = { createBundledModsSeeder, fingerprintOf };
