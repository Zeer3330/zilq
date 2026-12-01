// dev/mobile-probe/node/serve-for-phone.mjs
// 把探针脚本挂到局域网，手机上的 Termux 用一条 curl 就能取走。只发这一个文件，用完 Ctrl+C 关掉。
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FILES = {
    '/probe-core.mjs': path.join(HERE, 'probe-core.mjs'),
    '/probe.mjs': path.join(HERE, 'probe-core.mjs'),
};

const lanAddress = () => {
    const candidates = [];
    for (const [name, list] of Object.entries(os.networkInterfaces())) {
        for (const item of list ?? []) {
            if (item.family !== 'IPv4' || item.internal) continue;
            // 私有网段优先：手机和电脑一般都在这些网段里。
            const isPrivate = /^192\.168\.|^10\.|^172\.(1[6-9]|2\d|3[01])\./.test(item.address);
            candidates.push({ name, address: item.address, isPrivate });
        }
    }
    return candidates.sort((a, b) => Number(b.isPrivate) - Number(a.isPrivate))[0] ?? null;
};

const target = lanAddress();
if (!target) {
    console.error('[serve] 没找到局域网地址：把手机和电脑连到同一个 WiFi 再试。');
    process.exit(1);
}

const server = http.createServer((request, response) => {
    const file = FILES[request.url?.split('?')[0] ?? ''];
    if (!file) {
        response.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
        response.end('只有 /probe-core.mjs');
        return;
    }
    const body = fs.readFileSync(file);
    response.writeHead(200, {
        'content-type': 'text/javascript; charset=utf-8',
        'content-length': body.length,
        'cache-control': 'no-store',
    });
    response.end(body);
});

const PORT = Number(process.env.PROBE_PORT) || 8787;
server.listen(PORT, target.address, () => {
    console.log(`\n探针已挂到：http://${target.address}:${PORT}/probe-core.mjs  （网卡 ${target.name}）`);
    console.log('手机（同一 WiFi）在 Termux 里依次执行：\n');
    console.log('  pkg update && pkg install -y nodejs');
    console.log(`  curl -O http://${target.address}:${PORT}/probe-core.mjs`);
    console.log('  node probe-core.mjs');
    console.log('\n跑完把这一行的输出整段贴回来：');
    console.log('  node probe-core.mjs --compact\n');
    console.log('Ctrl+C 结束。\n');
});

for (const signal of ['SIGINT', 'SIGTERM']) {
    process.on(signal, () => server.close(() => process.exit(0)));
}
