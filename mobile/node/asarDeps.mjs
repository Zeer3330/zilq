// mobile/node/asarDeps.mjs
// 纯 node 读不了 Electron 的 .asar：音源产物把依赖压在 `dist-mods/<id>/deps.<hash>.asar` 里，
// 手机上 require 会直接 MODULE_NOT_FOUND。这里在宿主启动时把每个 asar 解到同名的普通目录，
// 再把 `xxx.asar/...` 的解析改到 `xxx/...`——模块自己看到的路径还是原来的，不用改音源代码。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/** asar 是个「8 字节头 + 4 字节 JSON 长度 + JSON 清单 + 拼接的文件体」。 */
const readAsarIndex = (file) => {
    const fd = fs.openSync(file, 'r');
    try {
        const head = Buffer.alloc(16);
        fs.readSync(fd, head, 0, 16, 0);
        const jsonLength = head.readUInt32LE(12);
        const jsonBuffer = Buffer.alloc(jsonLength);
        fs.readSync(fd, jsonBuffer, 0, jsonLength, 16);
        // 数据从第 8 字节开始的 header pickle 之后：JSON 读完后还有两字节对齐填充，
        // 用 16 + jsonLength 会多带出 `}\n`，解出来的 package.json 变成 `}\n{...}` 解析不了。
        const headerSize = head.readUInt32LE(4);
        return { index: JSON.parse(jsonBuffer.toString('utf8')), dataOffset: 8 + headerSize, fd };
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


/**
 * 解包之后（不是宿主启动最开头！）再打两个运行环境补丁：
 * 1. os.tmpdir() 在 Android 上给 /tmp，这个 Node 又不认 TMPDIR → 换成私有 tmp 目录；
 * 2. 这个 libnode 没带 ICU，TextDecoder 的 { fatal: true } 会抛 ERR_NO_ICU。
 * 补丁直接改私有目录里的脚本文本，解包时重来一遍也幂等。
 */
const patchRuntimeQuirks = (dir, tmpDir, depth = 0) => {
    if (depth > 8 || !fs.existsSync(dir)) return;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const file = path.join(dir, entry.name);
        if (entry.isDirectory()) {
            patchRuntimeQuirks(file, tmpDir, depth + 1);
            continue;
        }
        if (!entry.name.endsWith('.js') && !entry.name.endsWith('.cjs')) continue;
        let code = fs.readFileSync(file, 'utf8');
        const patched = code
            // 两种写法都有：`os.tmpdir()` 和 `require('os').tmpdir()`。
            .replace(/(?:os|require\(\s*['"]os['"]\s*\))\s*\.\s*tmpdir\(\)/g, JSON.stringify(tmpDir))
            .replaceAll('{ fatal: true }', '{}');
        if (patched === code) continue;
        fs.writeFileSync(file, patched);
    }
};

/**
 * 解出所有 deps.*.asar。
 * 关键：音源产物里写着 `createRequire(join(__dirname, "deps.<hash>.asar", "node_modules", "_"))`——
 * 桌面靠 Electron 把 .asar 当虚拟目录，纯 node 没这能力。所以解出来的目录必须**还叫那个 .asar 名字**，
 * 直接造一个同名真目录，比 patch Module._resolveFilename 稳。
 * 返回准备好的目录数。
 */
export const prepareAsarDeps = (distModsDir, log = console.log, tmpDir = path.join(os.tmpdir(), 'zilq')) => {
    if (!fs.existsSync(distModsDir)) return 0;
    let prepared = 0;
    for (const modId of fs.readdirSync(distModsDir)) {
        const dir = path.join(distModsDir, modId);
        if (!fs.statSync(dir).isDirectory()) continue;
        for (const entry of fs.readdirSync(dir)) {
            if (!entry.endsWith('.asar')) continue;
            const asarPath = path.join(dir, entry);
            // 已经换成真目录了（里面有 node_modules）就跳过。
            if (fs.existsSync(path.join(asarPath, 'node_modules'))) {
                // worker.cjs / index.cjs 在 deps 目录外面，也要一起打补丁。
                patchRuntimeQuirks(dir, tmpDir);
                prepared += 1;
                continue;
            }
            const staging = `${asarPath}.extract`;
            try {
                fs.rmSync(staging, { recursive: true, force: true });
                fs.mkdirSync(staging, { recursive: true });
                extract(asarPath, staging);
                fs.rmSync(asarPath, { force: true });
                fs.renameSync(staging, asarPath);
                patchRuntimeQuirks(dir, tmpDir);
                log(`[asar] ${modId}/${entry} 已解成真目录`);
                prepared += 1;
            } catch (error) {
                log(`[asar] ${modId}/${entry} 解包失败：${error?.message ?? error}`);
            }
        }
    }
    return prepared;
};
