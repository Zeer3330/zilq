// mobile/scripts/fetch-libnode.mjs
// 取带 full-ICU 的 Android libnode（Node 22.23.2，OpenFlun 预编），展开到工程里：
//   jniLibs/<abi>/libnode.so + cpp/include/node
// 为什么不用 npm 那份 nodejs-mobile-react-native 18.20.4：它是 --with-intl=none，
// 音源依赖里的 \p{ID_Start} 之类 Unicode 属性正则直接报错，外挂 icudt*.dat 也没用（libnode 没编 ICU）。
// 用法：node mobile/scripts/fetch-libnode.mjs [abi]
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '../..');
const ABIS = process.argv[2] ? [process.argv[2]] : ['arm64-v8a', 'x86_64'];
const VERSION = process.env.LIBNODE_VERSION ?? 'v22.23.2';
const MIRRORS = [
    'https://ghfast.top/',
    'https://gh-proxy.com/',
    'https://ghproxy.net/',
    '',
];
const asset = `https://github.com/OpenFlun/nodejs-mobile/releases/download/${VERSION}/android-libnode.zip`;
const zipPath = path.join(REPO, '.zilq-mobile-data/libnode22/android-libnode.zip');

const download = () => {
    fs.mkdirSync(path.dirname(zipPath), { recursive: true });
    for (const mirror of MIRRORS) {
        const url = `${mirror}${asset}`;
        console.log(`[libnode] 下载 ${url}`);
        try {
            execFileSync('curl', ['-sL', '-f', '-m', '900', '-o', zipPath, url], { stdio: 'inherit' });
            if (fs.statSync(zipPath).size > 50_000_000) return;
        } catch {
            console.warn('[libnode] 这个镜像不行，换下一个');
        }
    }
    throw new Error('没有下载成功');
};

if (!fs.existsSync(zipPath) || fs.statSync(zipPath).size < 50_000_000) download();

const work = path.dirname(zipPath);
// Git Bash 的 tar 会把 F:/... 当远程主机，所以 cwd + 相对文件名。
execFileSync('unzip', ['-oq', 'android-libnode.zip', 'libnode/include/*'], { stdio: 'inherit', cwd: work });
for (const abi of ABIS) {
    execFileSync('unzip', ['-oq', 'android-libnode.zip', `libnode/bin/${abi}/libnode.so`], { stdio: 'inherit', cwd: work });
    const jniDir = path.join(REPO, 'mobile/app/src/main/jniLibs', abi);
    fs.mkdirSync(jniDir, { recursive: true });
    fs.copyFileSync(path.join(work, `libnode/bin/${abi}/libnode.so`), path.join(jniDir, 'libnode.so'));
    console.log(`[libnode] ${abi} 就位（Node ${VERSION} full-ICU）`);
}
const includeTarget = path.join(REPO, 'mobile/app/src/main/cpp/include');
fs.rmSync(includeTarget, { recursive: true, force: true });
fs.mkdirSync(includeTarget, { recursive: true });
fs.cpSync(path.join(work, 'libnode/include/node'), path.join(includeTarget, 'node'), { recursive: true });
