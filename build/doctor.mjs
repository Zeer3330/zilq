import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, statSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// build/doctor.mjs
// Says what this machine is missing before `npm run build:electron` finds out the hard way: the
// toolchains beforePack compiles with (cmake, MSVC, cargo), the resources extraResources copies
// (models, ffmpeg, MNN, Steam Audio), the build outputs it assumes (dist, dist-mods), the routes
// those downloads take, and electron-builder's own cache. `--fix` runs the downloads that need no
// human, and only those: a missing compiler is reported with the command that installs it.
//
// Why it exists: every one of those checks lived inside a build step that threw one line and
// stopped, so a fresh clone learned about cmake after fetching 133MB of weights, and learned about
// MSVC after compiling MNN's dependency tree. The order here is cheapest first.
//
// Read-only unless --fix. Exit code 1 when something that would stop a package is missing.

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const argv = process.argv.slice(2);
const flag = (name) => argv.includes(name);
/** `--name value` and `--name=value` both work; a long path after `--only` is easy to mistype as `=`. */
const option = (name) => {
    const inline = argv.find((token) => token.startsWith(`${name}=`));
    if (inline) return inline.slice(name.length + 1);
    const index = argv.indexOf(name);
    return index >= 0 ? argv[index + 1] ?? null : null;
};

const PLATFORM = option('--platform') ?? process.platform;
const ARCH = option('--arch') ?? process.arch;
const OS_NAME = { darwin: 'mac', win32: 'win' }[PLATFORM] ?? PLATFORM;
const OS_ARCH = `${OS_NAME}-${ARCH}`;
const WANT_FIX = flag('--fix');
const ONLY = option('--only');
const AS_JSON = flag('--json');
const SKIP_HASH = flag('--fast');

/** Blocker: no package can come out. Needed: a package comes out without a feature. Optional: a feature that ships off. */
const LEVELS = { blocker: 'blocker', needed: 'needed', optional: 'optional' };

const results = [];

const record = ({ level, id, title, status, detail, fix = null, auto = false }) => {
    results.push({ level, id, title, status, detail, fix: status === 'ok' ? null : fix, auto: status === 'ok' ? false : auto });
};

/** stdout+stderr of a command that ran, or null when it is not there / failed. */
const capture = (command, args = [], options = {}) => {
    const result = spawnSync(command, args, { encoding: 'utf8', timeout: 30_000, windowsHide: true, ...options });
    if (result.error || result.status !== 0) return null;
    return `${result.stdout ?? ''}${result.stderr ?? ''}`.trim();
};

const firstVersion = (text) => {
    const match = /(\d+)\.(\d+)(?:\.(\d+))?/.exec(text ?? '');
    return match ? match.slice(1).map((part) => Number(part ?? 0)) : null;
};

const atLeast = (found, wanted) => {
    if (!found) return false;
    for (let index = 0; index < wanted.length; index += 1) {
        if ((found[index] ?? 0) > wanted[index]) return true;
        if ((found[index] ?? 0) < wanted[index]) return false;
    }
    return true;
};

const formatVersion = (parts) => (parts ? parts.join('.') : '?');

const sha256File = async (file) => createHash('sha256').update(await readFile(file)).digest('hex');

const sizeText = (bytes) => (bytes >= 1e6 ? `${(bytes / 1e6).toFixed(0)} MB` : `${Math.round(bytes / 1000)} KB`);

/** Newest mtime under `dir`, in ms; 0 when it does not exist. */
const newestMtime = (dir) => {
    if (!existsSync(dir)) return 0;
    let newest = 0;
    for (const relative of readdirSync(dir, { recursive: true })) {
        const stat = statSync(path.join(dir, relative), { throwIfNoEntry: false });
        if (stat?.isFile() && stat.mtimeMs > newest) newest = stat.mtimeMs;
    }
    return newest;
};

// ---------------------------------------------------------------------------------------------
// Toolchain

const VSWHERE = 'C:\\Program Files (x86)\\Microsoft Visual Studio\\Installer\\vswhere.exe';

/** The MSVC installation that has the C++ toolset, or null. cl.exe is not on PATH outside a dev prompt. */
const msvcInstallation = () => {
    if (PLATFORM !== 'win32') return null;
    const fromVswhere = existsSync(VSWHERE)
        ? capture(VSWHERE, ['-latest', '-products', '*', '-requires', 'Microsoft.VisualStudio.Component.VC.Tools.x86.x64', '-property', 'installationPath'])
        : null;
    const candidates = [
        ...(fromVswhere ? fromVswhere.split(/\r?\n/).map((line) => line.trim()).filter(Boolean) : []),
        ...['C:\\Program Files\\Microsoft Visual Studio', 'C:\\Program Files (x86)\\Microsoft Visual Studio']
            .flatMap((base) => (existsSync(base) ? readdirSync(base).map((year) => path.join(base, year)) : []))
            .flatMap((year) => ['BuildTools', 'Community', 'Professional', 'Enterprise'].map((edition) => path.join(year, edition))),
    ];
    return candidates.find((installation) => existsSync(path.join(installation, 'VC', 'Tools', 'MSVC'))) ?? null;
};

/** The newest cl.exe under an installation, or null. */
const msvcCompiler = (installation) => {
    if (!installation) return null;
    const tools = path.join(installation, 'VC', 'Tools', 'MSVC');
    if (!existsSync(tools)) return null;
    for (const version of readdirSync(tools).sort().reverse()) {
        for (const host of ['Hostx64', 'Hostx86']) {
            for (const target of ['x64', 'x86']) {
                const cl = path.join(tools, version, 'bin', host, target, 'cl.exe');
                if (existsSync(cl)) return cl;
            }
        }
    }
    return null;
};

const checkToolchain = () => {
    const node = firstVersion(process.versions.node);
    const nodeOk = atLeast(node, [24]);
    record({
        level: LEVELS.blocker,
        id: 'node',
        title: 'Node.js',
        status: nodeOk ? 'ok' : 'warn',
        detail: nodeOk
            ? `v${formatVersion(node)}`
            : `v${formatVersion(node)}，engines 要求 ≥24（22 也能跑，但打包按 24 验证；本仓库用 dev-node24.cmd）`,
        fix: null,
    });

    // npm.cmd cannot be spawned without a shell on Windows (CVE-2024-27980), hence shell: true there.
    const npmVersion = firstVersion(capture('npm', ['--version'], { shell: PLATFORM === 'win32' }));
    record({
        level: LEVELS.needed,
        id: 'npm',
        title: 'npm',
        status: npmVersion ? 'ok' : 'fail',
        detail: npmVersion ? formatVersion(npmVersion) : '找不到 npm',
        fix: '装 Node 24（自带 npm）',
    });

    const cmakeText = capture('cmake', ['--version']);
    const cmakeVersion = firstVersion(cmakeText);
    const cmakeOk = atLeast(cmakeVersion, [3, 24]);
    record({
        level: LEVELS.blocker,
        id: 'cmake',
        title: 'CMake ≥3.24',
        status: cmakeOk ? 'ok' : 'fail',
        detail: cmakeOk
            ? formatVersion(cmakeVersion)
            : cmakeText === null ? '找不到 cmake（MNN 从源码编译要用）' : `${formatVersion(cmakeVersion)} 太旧`,
        fix: 'winget install --id Kitware.CMake -e   （或 https://cmake.org/download/）',
    });

    const installation = msvcInstallation();
    const cl = msvcCompiler(installation);
    record({
        level: LEVELS.blocker,
        id: 'msvc',
        title: 'MSVC C++ 工具链',
        status: cl ? 'ok' : 'fail',
        detail: cl ? `${cl}` : '找不到 cl.exe（MNN 编译要用；只装 VS 不带「使用 C++ 的桌面开发」不算）',
        fix: '安装 Visual Studio Build Tools，勾选「使用 C++ 的桌面开发」：https://aka.ms/vs/17/release/vs_BuildTools.exe',
    });

    const cargo = capture('cargo', ['--version']);
    record({
        level: LEVELS.optional,
        id: 'cargo',
        title: 'Rust / cargo',
        status: cargo ? 'ok' : 'warn',
        detail: cargo ? cargo.split(/\r?\n/)[0] : '找不到 cargo（只影响 Windows 壁纸助手，可先不装）',
        fix: 'winget install --id Rustlang.Rustup -e   （然后 npm run build:wallpaper-helper）',
    });

    const git = capture('git', ['--version']);
    record({
        level: LEVELS.needed,
        id: 'git',
        title: 'git',
        status: git ? 'ok' : 'fail',
        detail: git ?? '找不到 git（拉 MNN 源码、拉依赖要用）',
        fix: 'winget install --id Git.Git -e',
    });
};

// ---------------------------------------------------------------------------------------------
// Downloaded resources

const checkModels = async () => {
    const manifestPath = path.join(ROOT, 'shared', 'modelManifest.json');
    if (!existsSync(manifestPath)) {
        record({ level: LEVELS.needed, id: 'models', title: '分析模型', status: 'fail', detail: 'shared/modelManifest.json 不存在', fix: null });
        return;
    }
    const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
    for (const model of manifest.models) {
        const file = path.join(ROOT, 'models', model.file);
        const stat = statSync(file, { throwIfNoEntry: false });
        if (!stat?.isFile()) {
            record({
                level: LEVELS.needed,
                id: `model:${model.name}`,
                title: `模型 ${model.name}`,
                status: 'fail',
                detail: `models/${model.file} 不存在（${sizeText(model.bytes)}）`,
                fix: 'npm run models:fetch',
                auto: true,
            });
            continue;
        }
        if (stat.size !== model.bytes) {
            record({
                level: LEVELS.needed,
                id: `model:${model.name}`,
                title: `模型 ${model.name}`,
                status: 'fail',
                detail: `大小 ${sizeText(stat.size)}，应为 ${sizeText(model.bytes)}（截断的文件会静默算错）`,
                fix: 'npm run models:fetch',
                auto: true,
            });
            continue;
        }
        if (SKIP_HASH) {
            record({ level: LEVELS.needed, id: `model:${model.name}`, title: `模型 ${model.name}`, status: 'ok', detail: `${sizeText(stat.size)}（--fast：未校验 hash）`, fix: null });
            continue;
        }
        const digest = await sha256File(file);
        record({
            level: LEVELS.needed,
            id: `model:${model.name}`,
            title: `模型 ${model.name}`,
            status: digest === model.sha256 ? 'ok' : 'fail',
            detail: digest === model.sha256
                ? `${sizeText(stat.size)}, sha256 校验通过`
                : `sha256 ${digest.slice(0, 12)}… 与清单 ${model.sha256.slice(0, 12)}… 不符，可能是镜像替换或写了一半`,
            fix: '删掉 models/ 里这个文件后 npm run models:fetch',
            auto: true,
        });
    }
};

const checkFfmpeg = async () => {
    const { FFMPEG_ASSETS } = await import('../packaging/ffmpeg/fetch-ffmpeg.mjs');
    const asset = FFMPEG_ASSETS[OS_ARCH];
    if (!asset) {
        record({ level: LEVELS.optional, id: 'ffmpeg', title: 'FFmpeg', status: 'warn', detail: `${OS_ARCH} 没有预构建产物，这个目标不带音频转码`, fix: null });
        return;
    }
    const binary = path.join(ROOT, 'build', 'ffmpeg', OS_ARCH, OS_NAME === 'win' ? 'ffmpeg.exe' : 'ffmpeg');
    const info = path.join(ROOT, 'build', 'ffmpeg', OS_ARCH, 'BUNDLE-INFO.txt');
    const present = existsSync(binary);
    record({
        level: LEVELS.needed,
        id: 'ffmpeg',
        title: 'FFmpeg（音频构建）',
        status: present && existsSync(info) ? 'ok' : 'fail',
        detail: present ? `build/ffmpeg/${OS_ARCH}` : `build/ffmpeg/${OS_ARCH} 为空`,
        fix: 'npm run build:ffmpeg',
        auto: true,
    });
};

const checkMnn = async () => {
    const library = { win32: 'folia_mnn.dll', darwin: 'libfolia_mnn.dylib' }[PLATFORM] ?? 'libfolia_mnn.so';
    const file = path.join(ROOT, 'build', 'mnn', OS_ARCH, library);
    if (existsSync(file)) {
        record({ level: LEVELS.needed, id: 'mnn', title: 'MNN 运行时', status: 'ok', detail: `build/mnn/${OS_ARCH}/${library}`, fix: null });
        return;
    }
    // A build interrupted inside `git fetch` leaves the source tree without a HEAD, and the builder
    // refuses to reuse it - so say that now rather than after the next attempt fails there.
    const { MNN_COMMIT } = await import('./buildMnnRuntime.mjs');
    const source = path.join(ROOT, 'build', '.mnn-src', MNN_COMMIT);
    const sourceHasGit = existsSync(path.join(source, '.git'));
    const head = sourceHasGit ? capture('git', ['-C', source, 'rev-parse', 'HEAD']) : null;
    const brokenSource = sourceHasGit && head !== MNN_COMMIT;
    record({
        level: LEVELS.needed,
        id: 'mnn',
        title: 'MNN 运行时',
        status: 'fail',
        detail: brokenSource
            ? `缺库，而且 build/.mnn-src 里有一次没拉完的 MNN 源码（${head ? 'HEAD 不对' : '读不出 HEAD'}）；先删掉 build/.mnn-src，否则编译会直接失败`
            : `build/mnn/${OS_ARCH}/${library} 不存在（分轨/节拍的 CPU 路径靠它）`,
        fix: brokenSource ? '删掉 build/.mnn-src，再 npm run doctor -- --fix' : 'npm run doctor -- --fix（需要 cmake + MSVC）',
        auto: !brokenSource,
    });
};

const checkSteamAudio = async () => {
    const { hasSteamAudioFor } = await import('./fetchSteamAudio.mjs');
    if (!hasSteamAudioFor(PLATFORM, ARCH)) {
        record({ level: LEVELS.optional, id: 'steam-audio', title: 'Steam Audio', status: 'ok', detail: `${OS_ARCH} 无官方库，应用不带房间声（正常）`, fix: null });
        return;
    }
    const dir = path.join(ROOT, 'build', 'steam-audio', OS_ARCH);
    const present = existsSync(dir) && readdirSync(dir).some((name) => /\.(dll|so|dylib)$/.test(name));
    record({
        level: LEVELS.optional,
        id: 'steam-audio',
        title: 'Steam Audio（房间声）',
        status: present ? 'ok' : 'warn',
        detail: present ? `build/steam-audio/${OS_ARCH}` : `build/steam-audio/${OS_ARCH} 为空；不带则场景没有房间声，包照出`,
        fix: 'npm run steam-audio:fetch',
        auto: true,
    });
};

const checkWallpaperHelper = () => {
    if (PLATFORM !== 'win32') {
        record({ level: LEVELS.optional, id: 'wallpaper-helper', title: '壁纸助手', status: 'ok', detail: '非 Windows 目标，不需要', fix: null });
        return;
    }
    const file = path.join(ROOT, 'build', 'folia-wallpaper-helper.exe');
    record({
        level: LEVELS.optional,
        id: 'wallpaper-helper',
        title: '壁纸助手（Windows）',
        status: existsSync(file) ? 'ok' : 'warn',
        detail: existsSync(file) ? 'build/folia-wallpaper-helper.exe' : '不存在；不带则没有「壁纸模式」，包照出',
        fix: 'npm run build:wallpaper-helper（需要 cargo）',
    });
};

// ---------------------------------------------------------------------------------------------
// Build outputs

const checkDist = () => {
    const index = path.join(ROOT, 'dist', 'index.html');
    if (!existsSync(index)) {
        record({ level: LEVELS.blocker, id: 'dist', title: '渲染层 dist', status: 'fail', detail: 'dist/ 还没构建过', fix: 'npx vite build' });
        return;
    }
    const built = statSync(index).mtimeMs;
    const source = newestMtime(path.join(ROOT, 'src'));
    const stale = source > built;
    record({
        level: LEVELS.blocker,
        id: 'dist',
        title: '渲染层 dist',
        status: stale ? 'warn' : 'ok',
        detail: stale
            ? `dist 构建于 ${new Date(built).toLocaleString()}，src/ 有更晚的改动（${new Date(source).toLocaleString()}），打出来是旧界面`
            : `构建于 ${new Date(built).toLocaleString()}`,
        fix: 'npx vite build',
    });
};

const checkSources = async () => {
    const { bundledSourceDirs, builtModsMismatch } = await import('./bundledSources.mjs');
    let selected;
    let mismatch;
    try {
        selected = bundledSourceDirs();
        mismatch = builtModsMismatch(selected, path.join(ROOT, 'dist-mods'));
    } catch (error) {
        record({ level: LEVELS.needed, id: 'dist-mods', title: '音源模组', status: 'fail', detail: `读不出要带哪些音源：${error.message}`, fix: null });
        return;
    }
    record({
        level: LEVELS.needed,
        id: 'dist-mods',
        title: '音源模组',
        status: mismatch ? 'fail' : 'ok',
        detail: mismatch ?? `dist-mods 与选择一致（${selected.length} 个：${selected.join('、')}）`,
        fix: mismatch ? '用同一个 FOLIA_BUNDLED_SOURCES 跑 npm run sources:build' : null,
    });
};

const checkIcons = () => {
    const wanted = ['build/icon.png', 'build/trayTemplate.png', 'build/trayTemplate@2x.png'];
    const missing = wanted.filter((relative) => !existsSync(path.join(ROOT, relative)));
    record({
        level: LEVELS.blocker,
        id: 'icons',
        title: '图标资源',
        status: missing.length === 0 ? 'ok' : 'fail',
        detail: missing.length === 0 ? `${wanted.length} 个都在` : `缺 ${missing.join('、')}（extraResources 引用了它们）`,
        fix: null,
    });
};

const checkNodeModules = () => {
    const electron = path.join(ROOT, 'node_modules', 'electron', 'dist');
    const builder = path.join(ROOT, 'node_modules', 'electron-builder');
    record({
        level: LEVELS.blocker,
        id: 'node_modules',
        title: '依赖与 Electron 二进制',
        status: existsSync(electron) && existsSync(builder) ? 'ok' : 'fail',
        detail: existsSync(electron) && existsSync(builder) ? 'node_modules 完整' : 'node_modules 缺失或 Electron 二进制未下载（node node_modules/electron/install.js）',
        fix: 'npm ci --registry=https://registry.npmmirror.com',
    });
};

const builderCacheDir = () => {
    if (PLATFORM === 'win32') {
        return path.join(process.env.LOCALAPPDATA ?? path.join(os.homedir(), 'AppData', 'Local'), 'electron-builder', 'Cache');
    }
    if (PLATFORM === 'darwin') return path.join(os.homedir(), 'Library', 'Caches', 'electron-builder');
    return path.join(process.env.XDG_CACHE_HOME ?? path.join(os.homedir(), '.cache'), 'electron-builder');
};

const checkBuilderCache = () => {
    if (PLATFORM !== 'win32') {
        record({ level: LEVELS.optional, id: 'builder-cache', title: 'electron-builder 缓存', status: 'ok', detail: '只在 Windows 目标上检查 NSIS', fix: null });
        return;
    }
    const cache = builderCacheDir();
    const hasNsis = existsSync(path.join(cache, 'nsis'));
    record({
        level: LEVELS.optional,
        id: 'builder-cache',
        title: 'electron-builder 缓存（NSIS）',
        status: hasNsis ? 'ok' : 'warn',
        detail: hasNsis ? cache : `${cache} 还没有 nsis，首次打包要从 GitHub 下；国内慢就先设 ELECTRON_BUILDER_BINARIES_MIRROR=https://npmmirror.com/mirrors/electron-builder-binaries/`,
        fix: null,
    });
};

// ---------------------------------------------------------------------------------------------
// Network

const PROBES = [
    { id: 'github', host: 'GitHub 本体', url: 'https://github.com', matters: 'ffmpeg / Steam Audio / electron-builder 二进制的唯一来源' },
    { id: 'gh-proxy', host: 'gh-proxy.com', url: 'https://gh-proxy.com', matters: '模型与 GitHub 资源的国内代理' },
    { id: 'npmmirror', host: 'registry.npmmirror.com', url: 'https://registry.npmmirror.com', matters: 'npm 依赖与 electron-builder 二进制镜像' },
    { id: 'hf-mirror', host: 'hf-mirror.com', url: 'https://hf-mirror.com', matters: '模型的后备镜像' },
];

const probe = async (url, timeoutMs = 6000) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(new Error('超时')), timeoutMs);
    try {
        const response = await fetch(url, { method: 'HEAD', redirect: 'follow', signal: controller.signal });
        return { reachable: response.status < 500, status: response.status };
    } catch (error) {
        return { reachable: false, status: 0, reason: error?.cause?.message ?? error.message };
    } finally {
        clearTimeout(timer);
    }
};

const checkNetwork = async () => {
    const answers = await Promise.all(PROBES.map((entry) => probe(entry.url)));
    answers.forEach((answer, index) => {
        const entry = PROBES[index];
        record({
            level: LEVELS.needed,
            id: `net:${entry.id}`,
            title: `网络 ${entry.host}`,
            status: answer.reachable ? 'ok' : 'warn',
            detail: answer.reachable ? `可达（HTTP ${answer.status}）` : `不可达（${answer.reason ?? `HTTP ${answer.status}`}）—— ${entry.matters}`,
            fix: '换网络/代理后重跑 npm run doctor',
        });
    });
};

// ---------------------------------------------------------------------------------------------
// Fix

/**
 * Git Bash puts an MSYS `tar` first on PATH, and that tar reads a `C:\...` argument as `host:path`
 * and tries to open an SSH connection ("Cannot connect to C: resolve failed"). prepareBundledFfmpeg
 * extracts with `tar -xzf archive -C <tmp>`, so on Windows the download succeeds and the extract
 * fails. Windows' own bsdtar (System32\tar.exe) takes the same arguments and the Windows path.
 * Only this process is affected; the build scripts themselves are left alone.
 */
const preferWindowsTar = () => {
    if (PLATFORM !== 'win32') return;
    const system32 = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32');
    if (!existsSync(path.join(system32, 'tar.exe'))) return;
    process.env.PATH = `${system32};${process.env.PATH ?? ''}`;
    process.env.Path = process.env.PATH;
};

/** Whether the compilers beforePack needs for MNN are here, and what is missing if not. */
const compilersReady = () => {
    const cmakeOk = atLeast(firstVersion(capture('cmake', ['--version'])), [3, 24]);
    const msvcOk = PLATFORM === 'win32' ? Boolean(msvcCompiler(msvcInstallation())) : true;
    const missing = [!cmakeOk && 'cmake ≥3.24', !msvcOk && 'MSVC C++ 工具链'].filter(Boolean);
    return { ok: missing.length === 0, missing };
};

const runFixes = async (pending) => {
    preferWindowsTar();
    const wanted = new Set(pending.map((item) => item.id));
    const steps = [
        {
            matches: () => [...wanted].some((id) => id.startsWith('model:')),
            label: '下载分析模型（sha256 校验，多镜像依次尝试）',
            run: async () => {
                const { prepareBundledModels } = await import('./fetchModels.mjs');
                await prepareBundledModels({ outputDir: path.join(ROOT, 'models') });
            },
        },
        {
            matches: () => wanted.has('ffmpeg'),
            label: `下载 FFmpeg（${OS_ARCH}）`,
            run: async () => {
                const { prepareBundledFfmpeg } = await import('../packaging/ffmpeg/fetch-ffmpeg.mjs');
                await prepareBundledFfmpeg({ platform: PLATFORM, arch: ARCH, outputRoot: path.join(ROOT, 'build', 'ffmpeg') });
            },
        },
        {
            matches: () => wanted.has('mnn'),
            label: '编译 MNN 运行时（拉源码 + cmake，第一次要几分钟）',
            // Fetching MNN's source is a few hundred MB through a shallow fetch; doing that only to
            // fail on a missing compiler wastes the slowest part of the fix. Check first.
            skip: () => {
                const ready = compilersReady();
                return ready.ok ? null : `缺 ${ready.missing.join('、')}；先装上再重跑，这里没有下载任何东西`;
            },
            run: async () => {
                const { prepareBundledMnn } = await import('./buildMnnRuntime.mjs');
                await prepareBundledMnn({ platform: PLATFORM, arch: ARCH });
            },
        },
        {
            matches: () => wanted.has('steam-audio'),
            label: '下载 Steam Audio',
            run: async () => {
                const { prepareSteamAudio } = await import('./fetchSteamAudio.mjs');
                await prepareSteamAudio({ optional: true });
            },
        },
    ];

    for (const step of steps) {
        if (!step.matches()) continue;
        const skip = step.skip?.();
        if (skip) {
            console.log(`\n[doctor] 跳过：${step.label}`);
            console.log(`[doctor]   ${skip}`);
            continue;
        }
        console.log(`\n[doctor] 修复：${step.label}`);
        try {
            await step.run();
            console.log('[doctor] 完成');
        } catch (error) {
            console.warn('[doctor] 失败：', error);
        }
    }
};

// ---------------------------------------------------------------------------------------------
// Report

const SYMBOL = { ok: '  ok  ', warn: ' warn ', fail: ' MISS ' };
const ORDER = { blocker: 0, needed: 1, optional: 2 };

const printReport = (list) => {
    const sorted = [...list].sort((a, b) => ORDER[a.level] - ORDER[b.level]);
    let lastLevel = null;
    for (const item of sorted) {
        if (item.level !== lastLevel) {
            const heading = { blocker: '阻塞（缺了打不出包）', needed: '必需（缺了功能不完整）', optional: '可选（缺了少一个功能）' }[item.level];
            console.log(`\n[doctor] ${heading}`);
            lastLevel = item.level;
        }
        console.log(`[${SYMBOL[item.status]}] ${item.title}：${item.detail}`);
        if (item.status !== 'ok' && item.fix) console.log(`         修复：${item.fix}`);
    }
};

const summarize = (list) => {
    const count = (level, status) => list.filter((item) => item.level === level && item.status === status).length;
    const blockers = count('blocker', 'fail');
    const needed = count('needed', 'fail');
    const optionalOff = count('optional', 'fail') + count('optional', 'warn');
    const warns = count('blocker', 'warn') + count('needed', 'warn');
    console.log('');
    if (blockers === 0 && needed === 0) {
        console.log(`[doctor] 没有阻塞项${warns + optionalOff > 0 ? `（${warns + optionalOff} 项提醒）` : ''}，可以打包。`);
    } else {
        console.log(`[doctor] ${blockers} 项阻塞、${needed} 项必需缺失${optionalOff > 0 ? `、${optionalOff} 项可选未装` : ''}${warns > 0 ? `、${warns} 项提醒` : ''}。`);
    }
    const fixable = list.filter((item) => item.status !== 'ok' && item.auto);
    if (fixable.length > 0) console.log(`[doctor] 其中 ${fixable.length} 项可自动补全：npm run doctor -- --fix`);
    console.log(`[doctor] 目标平台 ${PLATFORM}-${ARCH}`);
};

/** Every check, in the order a fresh clone pays for them: cheapest first. */
const runChecks = async ({ network = true } = {}) => {
    checkToolchain();
    checkNodeModules();
    checkIcons();
    await checkModels();
    await checkFfmpeg();
    await checkMnn();
    await checkSteamAudio();
    checkWallpaperHelper();
    checkDist();
    await checkSources();
    checkBuilderCache();
    if (network) await checkNetwork();
};

const main = async () => {
    if (!AS_JSON) console.log(`[doctor] 检查 ${ROOT}（目标 ${PLATFORM}-${ARCH}${WANT_FIX ? '，含修复' : ''}）`);

    await runChecks();

    if (AS_JSON) {
        console.log(JSON.stringify(results, null, 2));
    } else {
        printReport(results);
        summarize(results);
    }

    if (WANT_FIX) {
        const only = ONLY ? new Set(ONLY.split(',').map((token) => token.trim()).filter(Boolean)) : null;
        const onlyWants = (id) => !only || only.has(id) || (id.startsWith('model:') && only.has('models'));
        const pending = results.filter((item) => item.status !== 'ok' && item.auto && onlyWants(item.id));
        if (pending.length === 0) {
            if (!AS_JSON) console.log(only ? `[doctor] --only=${ONLY} 范围内没有要补的项。` : '[doctor] 没有可自动补全的项。');
        } else {
            await runFixes(pending);
            results.length = 0;
            await runChecks({ network: false });
            console.log('\n[doctor] 修复后复查（网络检查略）');
            printReport(results);
            summarize(results);
        }
    }

    const blocking = results.some((item) => item.status === 'fail' && item.level !== LEVELS.optional);
    process.exitCode = blocking ? 1 : 0;
};

await main();
