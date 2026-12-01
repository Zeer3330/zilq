const fs = require('node:fs');
const path = require('node:path');
const { createSenderGuardedHandler } = require('../ipcAccessGuard.cjs');
const { activeGpuName } = require('../gpuPreference.cjs');
const { verified, readManifest, downloadModel } = require('./download.cjs');

// electron/selfcheck/host.cjs
// The main-process half of 设置 → 帮助 → 运行环境. One function says what is actually on disk, and
// one narrow channel repairs the only thing that CAN be repaired at runtime: the analysis weights.
// MNN and ffmpeg are compiled into the package; if they are gone the install is damaged and the UI
// says so, rather than offering a "download" that would have to compile C++ on the listener's machine.
//
// Models are checked with the same size+sha256 rule as the build (shared/modelManifest.json), and a
// repair writes to userData/components/models - which analysis/host.cjs reads as a second candidate.

const isFile = (file) => {
    try {
        return fs.statSync(file, { throwIfNoEntry: false })?.isFile() ?? false;
    } catch {
        return false;
    }
};

const hasLibrary = (dir) => {
    try {
        return fs.readdirSync(dir).some((name) => /\.(dll|so|dylib)$/.test(name));
    } catch {
        return false;
    }
};

/** Where each resource lives in this install, or in a dev checkout. */
const resourcePaths = ({ packaged, appRoot, resourcesPath }) => {
    const osName = { darwin: 'mac', win32: 'win' }[process.platform] ?? process.platform;
    const osArch = `${osName}-${process.arch}`;
    const library = { win32: 'folia_mnn.dll', darwin: 'libfolia_mnn.dylib' }[process.platform] ?? 'libfolia_mnn.so';
    const ffmpeg = osName === 'win' ? 'ffmpeg.exe' : 'ffmpeg';
    return {
        models: packaged ? path.join(resourcesPath, 'models') : path.join(appRoot, 'models'),
        mnn: packaged ? path.join(resourcesPath, 'mnn', library) : path.join(appRoot, 'build', 'mnn', osArch, library),
        ffmpeg: packaged ? path.join(resourcesPath, 'ffmpeg-audio', ffmpeg) : path.join(appRoot, 'build', 'ffmpeg', osArch, ffmpeg),
        steamAudio: packaged ? path.join(resourcesPath, 'steam-audio', osArch) : path.join(appRoot, 'build', 'steam-audio', osArch),
        builtinMods: packaged ? path.join(resourcesPath, 'builtin-mods') : path.join(appRoot, 'dist-mods'),
    };
};

/**
 * @param getDownloadModelsDir userData/components/models, the directory a repair writes to
 * @param getBundledSourceIds the source ids this install declares in its package.json
 * @param readGpuInfo () => Promise<GPUInfo>, from Electron's app.getGPUInfo('complete')
 */
const createRuntimeHealthHost = ({
    ipcMain,
    isTrustedSender,
    packaged,
    appRoot,
    resourcesPath = process.resourcesPath,
    getDownloadModelsDir,
    getBundledSourceIds = () => [],
    readGpuInfo,
}) => {
    const isTrusted = (event) => typeof isTrustedSender === 'function' && isTrustedSender(event);
    const guarded = (channel, handler) => createSenderGuardedHandler({ channel, isTrusted, handler });
    const paths = resourcePaths({ packaged, appRoot, resourcesPath });
    const downloaded = () => getDownloadModelsDir();

    /** One stat set per model. `damaged` means the file is there but fails the manifest's hash. */
    const inspectModels = async () => {
        const components = {};
        for (const model of readManifest().models) {
            const onDisk = [paths.models, downloaded()].map((dir) => path.join(dir, model.file)).find(isFile);
            const status = !onDisk ? 'missing' : await verified(onDisk, model) ? 'ok' : 'damaged';
            components[model.name] = { status, path: onDisk ?? null, bytes: model.bytes };
        }
        return components;
    };

    const inspectSourceMods = () => {
        const expected = getBundledSourceIds();
        const missing = expected.filter((id) => !fs.existsSync(path.join(paths.builtinMods, id)));
        return {
            status: missing.length === 0 ? 'ok' : 'missing',
            expected: expected.length,
            missing,
        };
    };

    const inspectGpu = async () => {
        if (typeof readGpuInfo !== 'function') return { status: 'unknown' };
        try {
            const info = await readGpuInfo();
            const devices = info?.gpuDevice ?? [];
            const active = activeGpuName(info);
            return {
                status: active ? 'ok' : 'software',
                active: active ?? null,
                adapters: devices.length,
            };
        } catch (error) {
            console.warn('[SelfCheck] could not read GPU info', error);
            return { status: 'unknown' };
        }
    };

    const scan = async () => {
        const [models, gpu] = await Promise.all([inspectModels(), inspectGpu()]);
        const components = {
            ...models,
            mnn: { status: isFile(paths.mnn) ? 'ok' : 'missing', path: isFile(paths.mnn) ? paths.mnn : null },
            ffmpeg: { status: isFile(paths.ffmpeg) ? 'ok' : 'missing', path: isFile(paths.ffmpeg) ? paths.ffmpeg : null },
            steamAudio: { status: hasLibrary(paths.steamAudio) ? 'ok' : 'missing', path: null },
            sourceMods: inspectSourceMods(),
            gpu,
        };
        // Only manifest weights can be repaired here: MNN and ffmpeg are compiled into the package,
        // and Steam Audio would need a 181MB SDK. Offering a button that the handler then refuses is
        // worse than saying plainly that a reinstall is needed.
        const modelNames = new Set(readManifest().models.map((model) => model.name));
        const repairable = Object.entries(components)
            .filter(([id, value]) => modelNames.has(id) && (value.status === 'missing' || value.status === 'damaged'))
            .map(([id]) => id);
        console.info(`[SelfCheck] scan: ${repairable.join(', ') || 'all present'}`);
        return { scannedAt: Date.now(), components, repairable };
    };

    ipcMain.handle('runtime-health-scan', guarded('runtime-health-scan', () => scan()));

    ipcMain.handle('runtime-health-repair', guarded('runtime-health-repair', async (event, id) => {
        // A model name from the manifest is the whole accepted input; no path from the renderer is
        // ever joined onto a directory here.
        const model = readManifest().models.find((entry) => entry.name === id);
        if (!model) throw new Error(`[SelfCheck] ${id} cannot be repaired at runtime`);
        try {
            // The installer's copy is the first candidate the worker reads. If it is intact there is
            // nothing to download, even when userData/components has no copy of its own.
            if (await verified(path.join(paths.models, model.file), model)) {
                return { ok: true, already: true };
            }
            const result = await downloadModel({
                name: id,
                dir: downloaded(),
                onProgress: ({ received, total }) => {
                    event.sender.send('runtime-health-progress', { id, received, total });
                },
            });
            return { ok: true, ...result };
        } catch (error) {
            console.warn(`[SelfCheck] repair of ${id} failed`, error);
            return { ok: false, error: error?.message ?? String(error) };
        }
    }));

    return { scan };
};

module.exports = { createRuntimeHealthHost };
