// mobile/scripts/fetch-libnode.mjs
// 取 nodejs-mobile 的预编 libnode（Android）并展开到工程里：jniLibs/<abi>/libnode.so + cpp/include/node。
// 这份东西 43MB，不进仓库。用法：node mobile/scripts/fetch-libnode.mjs [abi]
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '../..');
const ABI = process.argv[2] ?? 'arm64-v8a';
const VERSION = process.env.NODEJS_MOBILE_VERSION ?? 'nodejs-mobile-v0.3.3';
const MIRRORS = ['https://ghfast.top/', 'https://gh-proxy.com/', ''];
const asset = `https://github.com/JaneaSystems/nodejs-mobile/releases/download/${VERSION}/${VERSION}-android.zip`;
const zipPath = path.join(REPO, '.zilq-mobile-data/libnode/nodejs-mobile-android.zip');

const download = () => {
    fs.mkdirSync(path.dirname(zipPath), { recursive: true });
    for (const mirror of MIRRORS) {
        const url = `${mirror}${asset}`;
        console.log(`[libnode] 下载 ${url}`);
        try {
            execFileSync('curl', ['-L', '-f', '-m', '900', '-o', zipPath, url], { stdio: 'inherit' });
            if (fs.statSync(zipPath).size > 1_000_000) return;
        } catch {
            console.warn('[libnode] 这个镜像不行，换下一个');
        }
    }
    throw new Error('三个通道都没下载成功');
};

if (!fs.existsSync(zipPath) || fs.statSync(zipPath).size < 1_000_000) download();

// 用系统 unzip（Windows 上也有）比在 Node 里解压快，也省得引依赖。
const jniDir = path.join(REPO, 'mobile/app/src/main/jniLibs', ABI);
const includeDir = path.join(REPO, 'mobile/app/src/main/cpp');
fs.mkdirSync(jniDir, { recursive: true });
execFileSync('unzip', ['-o', '-j', zipPath, `bin/${ABI}/libnode.so`, '-d', jniDir], { stdio: 'inherit' });
execFileSync('unzip', ['-o', zipPath, 'include/node/*', '-d', includeDir], { stdio: 'inherit' });
console.log(`[libnode] 就位：${jniDir}/libnode.so`);
