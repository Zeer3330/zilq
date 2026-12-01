const { createHash } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

// electron/selfcheck/download.cjs
// The renderer's "repair" button for the analysis weights. Everything it needs - the files, their
// sizes, their sha256 and the mirror order - comes from shared/modelManifest.json, the same source
// the build used, so a repaired install cannot end up with weights the worker disagrees with.
//
// Downloads go to userData/components/models, NOT userData/models: the latter is the old download
// directory whose contents the app deletes at startup as legacy (electron/analysis/modelPaths.cjs).
// The analysis host is given this directory as a second candidate, so the worker reads what the
// settings page just repaired. Write to a .part first and rename only after the hash checks out.

const MANIFEST_PATH = path.join(__dirname, '..', '..', 'shared', 'modelManifest.json');

/** How long a mirror gets to start answering; the transfer has its own budget. */
const RESPOND_TIMEOUT_MS = 45_000;
const TRANSFER_TIMEOUT_MS = 15 * 60_000;

const readManifest = () => JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8'));

const sha256File = (file) => new Promise((resolve, reject) => {
    const hash = createHash('sha256');
    const stream = fs.createReadStream(file);
    stream.on('data', chunk => hash.update(chunk));
    stream.on('error', reject);
    stream.on('end', () => resolve(hash.digest('hex')));
});

/** Size and hash, not just existence: a truncated or mirror-substituted file loads and lies. */
const verified = async (file, model) => {
    try {
        const stat = await fs.promises.stat(file);
        return stat.isFile() && stat.size === model.bytes && await sha256File(file) === model.sha256;
    } catch {
        return false;
    }
};

/** Streams a response into `file`, reporting at most ~50 updates per model. */
const writeBody = async (response, file, total, onProgress) => {
    if (!response.body) {
        await fs.promises.writeFile(file, Buffer.from(await response.arrayBuffer()));
        onProgress?.({ received: total, total });
        return;
    }
    const reader = response.body.getReader();
    const handle = await fs.promises.open(file, 'w');
    let received = 0;
    let lastReport = 0;
    const step = Math.max(total / 50, 1e6);
    try {
        for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            await handle.write(Buffer.from(value));
            received += value.length;
            if (onProgress && received - lastReport >= step) {
                lastReport = received;
                onProgress({ received, total });
            }
        }
    } finally {
        await handle.close();
        reader.releaseLock();
    }
};

/**
 * Puts one verified model in `dir`. Already-correct files are left alone; every mirror is tried in
 * the manifest's order and a bad copy never gets renamed into place.
 * @returns {{ ok: true, from?: string, already?: boolean }}
 */
const downloadModel = async ({ name, dir, onProgress }) => {
    const data = readManifest();
    const model = data.models.find((entry) => entry.name === name);
    if (!model) throw new Error(`unknown model ${name}`);

    await fs.promises.mkdir(dir, { recursive: true });
    const target = path.join(dir, model.file);
    if (await verified(target, model)) return { ok: true, already: true };

    const failures = [];
    for (const template of data.mirrors) {
        const url = template.replace('{file}', model.file);
        const temporary = path.join(dir, `.${model.file}.${process.pid}.part`);
        let timer = null;
        try {
            const controller = new AbortController();
            timer = setTimeout(() => controller.abort(new Error('no response')), RESPOND_TIMEOUT_MS);
            const response = await fetch(url, { redirect: 'follow', signal: controller.signal });
            clearTimeout(timer);
            timer = setTimeout(() => controller.abort(new Error('transfer stalled')), TRANSFER_TIMEOUT_MS);
            if (!response.ok) throw new Error(`HTTP ${response.status} ${response.statusText}`);

            await writeBody(response, temporary, model.bytes, onProgress);
            clearTimeout(timer);
            timer = null;
            if (!await verified(temporary, model)) throw new Error('size or sha256 does not match the manifest');

            await fs.promises.rename(temporary, target);
            console.info(`[SelfCheck] ${name} repaired from ${new URL(url).host}`);
            return { ok: true, from: new URL(url).host };
        } catch (error) {
            if (timer) clearTimeout(timer);
            await fs.promises.rm(temporary, { force: true }).catch(() => {});
            failures.push(`${new URL(url).host}: ${error?.cause?.message ?? error?.message ?? error}`);
        }
    }
    throw new Error(`could not repair ${name}; tried ${failures.join('; ')}`);
};

module.exports = { downloadModel, readManifest, verified };
