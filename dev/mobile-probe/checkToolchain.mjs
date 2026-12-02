// dev/mobile-probe/android/checkToolchain.mjs
// 检查这台机器能不能编译 Android 工程：JDK、SDK、platform、build-tools、adb、NDK。
// 只读，不装任何东西；缺什么就把对应的安装命令打出来。
// 用法：node dev/mobile-probe/android/checkToolchain.mjs

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const NEED = { java: 17, compileSdk: '34', buildTools: '34.0.0', ndk: '26.1.10909125' };

const results = [];
const record = (name, ok, detail, hint, optional = false) => results.push({ name, ok, detail, hint, optional });

// java 把版本写到 stderr，gradle 在 Windows 上是个 .bat：所以要合并两路输出，并允许经 shell 启动。
const run = (command, args, { shell = false } = {}) => {
    const result = spawnSync(command, args, { encoding: 'utf8', timeout: 20000, shell });
    const text = `${result.stdout ?? ''}${result.stderr ?? ''}`.trim();
    return text || null;
};

// —— JDK ——
const javaVersion = (() => {
    const raw = run('java', ['-version']);
    if (!raw) return null;
    const match = /version "?(\d+)(?:\.(\d+))?/.exec(raw) ?? /java\.version = (\d+)/.exec(raw);
    return match ? Number(match[1]) : null;
})();
record(
    'JDK',
    javaVersion !== null && javaVersion >= NEED.java,
    javaVersion === null ? '没找到 java' : `java ${javaVersion}`,
    `装 JDK ${NEED.java}+：winget install --id EclipseAdoptium.Temurin.17.JDK`,
);

// —— SDK 根目录 ——
const sdkRoot = [process.env.ANDROID_HOME, process.env.ANDROID_SDK_ROOT,
    path.join(os.homedir(), 'AppData/Local/Android/Sdk')]
    .filter(Boolean)
    .find((dir) => fs.existsSync(dir));
record(
    'Android SDK',
    Boolean(sdkRoot),
    sdkRoot ?? 'ANDROID_HOME 没设，常见位置也没有',
    '装 Android Studio（自带 SDK），或只装 command-line tools 后 sdkmanager "platform-tools" "platforms;android-34" "build-tools;34.0.0"',
);

// —— platform / build-tools / ndk ——
const hasDir = (sub) => Boolean(sdkRoot) && fs.existsSync(path.join(sdkRoot, sub));
record('platforms;android-34', hasDir(`platforms/android-${NEED.compileSdk}`), hasDir(`platforms/android-${NEED.compileSdk}`) ? '有' : '缺',
    `sdkmanager "platforms;android-${NEED.compileSdk}"`);
record(`build-tools;${NEED.buildTools}`, hasDir(`build-tools/${NEED.buildTools}`), hasDir(`build-tools/${NEED.buildTools}`) ? '有' : '缺',
    `sdkmanager "build-tools;${NEED.buildTools}"`);
record('platform-tools（adb）', hasDir('platform-tools'), hasDir('platform-tools') ? '有' : '缺',
    'sdkmanager "platform-tools"；真机调试要用它');
record('NDK（可选）', hasDir('ndk'), hasDir('ndk') ? '有' : '没装（只在自编 libnode 时需要）',
    `sdkmanager "ndk;${NEED.ndk}"`, true);

// —— Gradle ——
const gradleVersion = (() => {
    const raw = run(process.platform === 'win32' ? 'gradle.bat' : 'gradle', ['--version'], { shell: process.platform === 'win32' });
    return raw?.split(/\r?\n/).find((line) => line.startsWith('Gradle'));
})();
record('Gradle', Boolean(gradleVersion), gradleVersion ?? '没有独立 gradle',
    '工程里没有 wrapper：用 Android Studio 打开会自动生成，或本地有 gradle 时 `gradle wrapper`');

// —— 本工程的版本约定 ——
const rootBuild = path.join(import.meta.dirname, '../../mobile/build.gradle.kts');
const agp = fs.existsSync(rootBuild) ? /com\.android\.application"\) version "([\d.]+)"/.exec(fs.readFileSync(rootBuild, 'utf8'))?.[1] : null;
record('本工程要求的 AGP', Boolean(agp), agp ?? '读不到 build.gradle.kts', 'AGP 8.5 需要 Gradle 8.7+ 与 JDK 17');

const width = Math.max(...results.map((item) => item.name.length)) + 2;
console.log('\nAndroid 工具链检查\n');
for (const item of results) {
    console.log(`${item.ok ? '✓' : '✗'} ${item.name.padEnd(width)}${item.detail}`);
    if (!item.ok && item.hint) console.log(`  ${' '.repeat(width)}→ ${item.hint}`);
}
const missing = results.filter((item) => !item.ok && !item.optional).length;
console.log(`\n${missing === 0 ? '齐了，可以 ./gradlew assembleDebug' : `缺 ${missing} 项`}\n`);
