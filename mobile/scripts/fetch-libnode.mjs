// mobile/scripts/fetch-libnode.mjs
// 取 nodejs-mobile 的预编 libnode（Android）并展开到工程里：jniLibs/<abi>/libnode.so + cpp/include/node。
// 用 npm 上的 nodejs-mobile-react-native（Node 18.20.4）：GitHub release 那份是 v0.3.3，还是 Node 12，
// 跑不了宿主脚本里的 ?? 和 fetch。这份 100MB 不进仓库。
// 用法：node mobile/scripts/fetch-libnode.mjs [abi]
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '../..');
// 不带参数就两个都取：真机 arm64-v8a，模拟器 x86_64。
const ABIS = process.argv[2] ? [process.argv[2]] : ['arm64-v8a', 'x86_64'];
const VERSION = process.env.NODEJS_MOBILE_VERSION ?? '18.20.4';
const MIRRORS = ['', 'https://registry.npmmirror.com'];
const tarball = `/-/nodejs-mobile-react-native-${VERSION}.tgz`;
const tgzPath = path.join(REPO, '.zilq-mobile-data/njm/njm.tgz');

const download = () => {
    fs.mkdirSync(path.dirname(tgzPath), { recursive: true });
    for (const base of MIRRORS) {
        const url = `${base || 'https://registry.npmjs.org'}/nodejs-mobile-react-native${tarball}`;
        console.log(`[libnode] 下载 ${url}`);
        try {
            execFileSync('curl', ['-sL', '-f', '-m', '900', '-o', tgzPath, url], { stdio: 'inherit' });
            if (fs.statSync(tgzPath).size > 10_000_000) return;
        } catch {
            console.warn('[libnode] 这个源不行，换下一个');
        }
    }
    throw new Error('没有下载成功');
};

if (!fs.existsSync(tgzPath) || fs.statSync(tgzPath).size < 10_000_000) download();

const work = path.join(REPO, '.zilq-mobile-data/njm');
fs.mkdirSync(work, { recursive: true });
const wanted = ABIS.map((abi) => `package/android/libnode/bin/${abi}/libnode.so`);
// 用相对文件名 + cwd：Git Bash 的 tar 会把 F:/... 当成「远程主机 F」。
execFileSync('tar', ['-xzf', path.basename(tgzPath), ...wanted, 'package/android/libnode/include'], { stdio: 'inherit', cwd: work });

for (const abi of ABIS) {
    const jniDir = path.join(REPO, 'mobile/app/src/main/jniLibs', abi);
    fs.mkdirSync(jniDir, { recursive: true });
    fs.copyFileSync(path.join(work, `package/android/libnode/bin/${abi}/libnode.so`), path.join(jniDir, 'libnode.so'));
    console.log(`[libnode] ${abi} → ${jniDir}/libnode.so`);
}

const includeTarget = path.join(REPO, 'mobile/app/src/main/cpp/include');
fs.rmSync(path.join(includeTarget, 'node'), { recursive: true, force: true });
fs.mkdirSync(includeTarget, { recursive: true });
fs.cpSync(path.join(work, 'package/android/libnode/include/node'), path.join(includeTarget, 'node'), { recursive: true });
console.log(`[libnode] 就位（Node ${VERSION}）`);
