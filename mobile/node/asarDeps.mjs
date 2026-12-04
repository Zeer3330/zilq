// mobile/node/asarDeps.mjs
// 纯 node 读不了 Electron 的 .asar：音源产物把依赖压在 `dist-mods/<id>/deps.<hash>.asar` 里，
// 手机上 require 会直接 MODULE_NOT_FOUND。这里在宿主启动时把每个 asar 解到同名的普通目录，
// 再把 `xxx.asar/...` 的解析改到 `xxx/...`——模块自己看到的路径还是原来的，不用改音源代码。
import fs from 'node:fs';
import path from 'node:path';
import Module from 'node:module';

/** asar 是个「8 字节头 + 4 字节 JSON 长度 + JSON 清单 + 拼接的文件体」。 */
const readAsarIndex = (file) => {
    const fd = fs.openSync(file, 'r');
    try {
        const head = Buffer.alloc(16);
        fs.readSync(fd, head, 0, 16, 0);
        const jsonLength = head.readUInt32LE(12);
        const jsonBuffer = Buffer.alloc(jsonLength);
        fs.readSync(fd, jsonBuffer, 0, jsonLength, 16);
        return { index: JSON.parse(jsonBuffer.toString('utf8')), dataOffset: 16 + jsonLength, fd };
    } catch (error) {
        fs.closeSync(fd);
        throw error;
    }
};

const extract = (asarPath, targetDir) => {
    const { index, dataOffset, fd } = readAsarIndex(asarPath);
    const walk = (node, relative) => {
        if (node.files) {
            for (const [name, child] of Object.entries(node.files)) {
                walk(child, path.join(relative, name));
            }
            return;
        }
        const out = path.join(targetDir, relative);
        fs.mkdirSync(path.dirname(out), { recursive: true });
        if (node.unpacked) return; // 打包时就没进 asar 的（原生模块），跳过
        const size = Number(node.size ?? 0);
        if (size === 0) {
            fs.writeFileSync(out, '');
            return;
        }
        const buffer = Buffer.alloc(size);
        fs.readSync(fd, buffer, 0, size, dataOffset + Number(node.offset));
        fs.writeFileSync(out, buffer);
    };
    try {
        walk(index, '');
    } finally {
        fs.closeSync(fd);
    }
};

/** 解出所有 deps.*.asar，并让 require 认这些目录。返回解出来的目录数。 */
export const prepareAsarDeps = (distModsDir, log = console.log) => {
    if (!fs.existsSync(distModsDir)) return 0;
    let prepared = 0;
    for (const modId of fs.readdirSync(distModsDir)) {
        const dir = path.join(distModsDir, modId);
        if (!fs.statSync(dir).isDirectory()) continue;
        for (const entry of fs.readdirSync(dir)) {
            if (!entry.endsWith('.asar')) continue;
            const asarPath = path.join(dir, entry);
            const target = path.join(dir, entry.slice(0, -'.asar'.length));
            if (!fs.existsSync(target)) {
                try {
                    fs.mkdirSync(target, { recursive: true });
                    extract(asarPath, target);
                    log(`[asar] ${modId}/${entry} 已解到 ${path.basename(target)}`);
                } catch (error) {
                    log(`[asar] ${modId}/${entry} 解包失败：${error?.message ?? error}`);
                    continue;
                }
            }
            prepared += 1;
        }
    }

    if (prepared === 0) return 0;

    // `…/deps.abc.asar/node_modules/x` → `…/deps.abc/node_modules/x`
    const resolve = Module._resolveFilename;
    Module._resolveFilename = function (request, parent, ...rest) {
        try {
            if (parent?.filename?.includes('.asar')) {
                parent = { ...parent, filename: parent.filename.replace(/\.asar(?=[\\/])/g, ''), path: parent.path };
            }
        } catch {
            // 改不动就按原样解析，由调用方看到真实错误
        }
        return resolve.call(this, request, parent, ...rest);
    };
    return prepared;
};
