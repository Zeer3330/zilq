// dev/mobile-probe/node/launch-web-probe.mjs
// 用本机 Electron 跑 web/ 探针页面的启动器：只做一件事——把 ELECTRON_RUN_AS_NODE 从环境里摘掉再起 electron。
// 这台机器全局设了那个变量，不摘掉 Electron 会以纯 Node 启动，窗口和 Chromium 都不会有。
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const electronBinary = require('electron');
const here = path.dirname(fileURLToPath(import.meta.url));

const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;

const child = spawn(electronBinary, [path.join(here, 'run-web-probe.cjs')], { env, stdio: 'inherit' });
child.on('exit', (code) => { process.exitCode = code ?? 0; });
