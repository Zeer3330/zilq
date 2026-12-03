// dev/mobile-probe/node/launch-play-probe.mjs
// 起 electron 跑 probe-play.cjs：这台机器预设了 ELECTRON_RUN_AS_NODE，不摘掉 Electron 会当纯 Node 起来。
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const electronBinary = require('electron');
const here = path.dirname(fileURLToPath(import.meta.url));

const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;

const child = spawn(electronBinary, [path.join(here, 'probe-play.cjs'), ...process.argv.slice(2)], {
    env,
    stdio: 'inherit',
});
child.on('exit', (code) => { process.exitCode = code ?? 0; });
