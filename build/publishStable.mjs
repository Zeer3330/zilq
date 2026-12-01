// build/publishStable.mjs
//
// 把 release/ 里刚打好的安装包发布到 fork 自己的滚动 release：tag 取
// electron/updateChannels.cjs 里 realeco 通道的 rollingReleaseTag（当前 stable），
// 仓库取 electron/fork.config.cjs 的 updatesRepo。每次发布覆盖同名资产，客户端读到的
// latest.yml 地址永远不变。
//
// 用法：
//   GH_TOKEN=xxx npm run publish:stable            # 真发布
//   node build/publishStable.mjs --dry-run         # 只看计划，不发请求
//
// 需要 fine-grained token，权限只要 Contents: Read and write，只给目标仓库。

import { createReadStream, existsSync, readFileSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { Readable } from 'node:stream';

const require = createRequire(import.meta.url);
const forkConfig = require('../electron/fork.config.cjs');
const { RELEASE_CHANNELS, compareVersions } = require('../electron/updateChannels.cjs');

const RELEASE_DIR = path.resolve(import.meta.dirname, '../release');
const PACKAGE_JSON = path.resolve(import.meta.dirname, '../package.json');
// 交接用：agent 拿不到交互式登录，用户把 fine-grained token 写到这个文件里，脚本自己读。
const TOKEN_FILE = path.resolve(import.meta.dirname, '../.gh-token');
const API = 'https://api.github.com';
const UPLOAD_API = 'https://uploads.github.com';
const ACCEPT = 'application/vnd.github+json';

const dryRun = process.argv.includes('--dry-run');

function log(message, extra) {
    console.log(`[发布] ${message}`, ...(extra === undefined ? [] : [extra]));
}

function fail(message) {
    console.error(`[发布] ${message}`);
    process.exit(1);
}

const repo = forkConfig.updatesRepo;
if (!repo?.owner || !repo?.repo) {
    fail('electron/fork.config.cjs 的 updatesRepo 没配 owner/repo。');
}
const tag = RELEASE_CHANNELS.realeco.rollingReleaseTag;
if (!tag) {
    fail('electron/updateChannels.cjs 里 realeco 通道没有 rollingReleaseTag，不知道发到哪个 tag。');
}
const assetUrl = (name) => `${repo.mirror || ''}https://github.com/${repo.owner}/${repo.repo}/releases/download/${tag}/${name}`;
const directAssetUrl = (name) => `https://github.com/${repo.owner}/${repo.repo}/releases/download/${tag}/${name}`;

const token = process.env.GH_TOKEN || (existsSync(TOKEN_FILE) ? readFileSync(TOKEN_FILE, 'utf8').trim() : '');
if (!token && !dryRun) {
    fail(`缺少凭据：设置 GH_TOKEN，或把 token 写进 ${TOKEN_FILE}（该文件已在 .gitignore 里）。`);
}

function github(pathname, init = {}) {
    return fetch(`${API}${pathname}`, {
        ...init,
        headers: {
            Accept: ACCEPT,
            Authorization: `Bearer ${token}`,
            'X-GitHub-Api-Version': '2022-11-28',
            ...(init.body ? { 'Content-Type': 'application/json' } : {}),
            ...init.headers,
        },
    });
}

function readVersionFromMetadata(text) {
    return /^version:\s*['"]?([^'"\s]+)['"]?\s*$/m.exec(text)?.[1] ?? null;
}

// latest.yml 是这次发布的真相来源：版本号、文件名都从它读，避免传错文件。
function readLatestMetadata() {
    const metadataPath = path.join(RELEASE_DIR, 'latest.yml');
    if (!existsSync(metadataPath)) {
        fail(`找不到 ${metadataPath}，先跑 npm run build:electron。`);
    }
    const text = readFileSync(metadataPath, 'utf8');
    const version = readVersionFromMetadata(text);
    const url = /^\s*-\s*url:\s*['"]?([^'"\s]+)['"]?\s*$/m.exec(text)?.[1];
    if (!version || !url) {
        fail('latest.yml 里没有读出 version / files[0].url。');
    }
    // 发错版本会同时踩两个坑：老用户收不到（版本没涨），新用户被降级（electron-updater 认 channel 时
    // allowDowngrade 为真）。这里直接拦在传输之前。
    const packaged = JSON.parse(readFileSync(PACKAGE_JSON, 'utf8')).version;
    if (packaged !== version) {
        fail(`release/latest.yml 是 ${version}，但 package.json 是 ${packaged}：先重新打包，别发旧产物。`);
    }
    return { version, url, metadataPath };
}

// 线上当前版本。直连读；直连不通才退回镜像，且只用来提示，不用于放行。
async function readOnlineVersion(version) {
    try {
        const response = await fetch(directAssetUrl('latest.yml'));
        if (response.status === 404) {
            log('线上还没有 latest.yml，按首次发布处理');
            return null;
        }
        if (!response.ok) {
            throw new Error(`${response.status} ${response.statusText}`);
        }
        return readVersionFromMetadata(await response.text());
    } catch (error) {
        log(`直连读线上版本失败（${error instanceof Error ? error.message : error}），问镜像`);
    }

    try {
        const response = await fetch(assetUrl('latest.yml'));
        if (!response.ok) {
            throw new Error(`${response.status} ${response.statusText}`);
        }
        const online = readVersionFromMetadata(await response.text());
        log(`镜像报告的线上版本是 ${online}（仅作参考，发布后请再确认一次）`);
        return online;
    } catch (error) {
        log(`镜像也读不到（${error instanceof Error ? error.message : error}），跳过版本比较`);
        return null;
    }
}

async function ensureRelease() {
    if (dryRun) {
        log(`[dry-run] 会确保 release ${tag} 存在（读不到就创建）`);
        return { id: 0, assets: [] };
    }
    const existing = await github(`/repos/${repo.owner}/${repo.repo}/releases/tags/${tag}`);
    if (existing.ok) {
        const release = await existing.json();
        log(`已存在 release ${tag}（id ${release.id}，${release.assets?.length ?? 0} 个资产）`);
        return release;
    }
    if (existing.status !== 404) {
        fail(`读取 release ${tag} 失败：${existing.status} ${await existing.text()}`);
    }
    const created = await github(`/repos/${repo.owner}/${repo.repo}/releases`, {
        method: 'POST',
        body: JSON.stringify({
            tag_name: tag,
            name: `Stable ${new Date().toISOString().slice(0, 10)}`,
            target_commitish: 'main',
            prerelease: false,
            // GitHub 这个字段只要字符串（"true"/"false"/"legacy"），传布尔会 422。
            make_latest: 'false',
            body: '滚动发布：资产每次覆盖，latest.yml 里的 version 才是当前版本。',
        }),
    });
    if (!created.ok) {
        fail(`创建 release ${tag} 失败：${created.status} ${await created.text()}`);
    }
    log(`已创建 release ${tag}`);
    return created.json();
}

// 安装包名里带版本号，所以「同名覆盖」清不掉上一版：把这一类资产整个清掉，release 才不无限长大。
function isReplaceableAsset(name) {
    return name === 'latest.yml' || /\.exe(?:\.blockmap)?$/i.test(name);
}

async function deleteAsset(assetId, name) {
    if (dryRun) {
        log(`[dry-run] 会删除旧资产 ${name}`);
        return;
    }
    const response = await github(`/repos/${repo.owner}/${repo.repo}/releases/assets/${assetId}`, { method: 'DELETE' });
    if (!response.ok && response.status !== 404) {
        fail(`删除资产 ${name} 失败：${response.status} ${await response.text()}`);
    }
    log(`已删除旧资产 ${name}`);
}

async function uploadAsset(releaseId, filePath) {
    const name = path.basename(filePath);
    const size = statSync(filePath).size;
    if (dryRun) {
        log(`[dry-run] 会上传 ${name}（${(size / 1024 / 1024).toFixed(1)} MB）`);
        return;
    }
    log(`上传 ${name}（${(size / 1024 / 1024).toFixed(1)} MB）…`);
    const response = await fetch(`${UPLOAD_API}/repos/${repo.owner}/${repo.repo}/releases/${releaseId}/assets?name=${encodeURIComponent(name)}`, {
        method: 'POST',
        headers: {
            Accept: ACCEPT,
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/octet-stream',
            'Content-Length': String(size),
            'X-GitHub-Api-Version': '2022-11-28',
        },
        body: Readable.toWeb(createReadStream(filePath)),
        duplex: 'half',
    });
    if (!response.ok) {
        fail(`上传 ${name} 失败：${response.status} ${await response.text()}`);
    }
    log(`已上传 ${name}`);
}

// GitHub 的资产刚上传完时，release 下载地址会有一小段 404（CDN 未生效），所以这里重试几轮，
// 直连和镜像都问。这是「刚发完立刻自检」的常态，不是失败。
async function readJustPublishedVersion(attempts = 5, delayMs = 3000) {
    for (let attempt = 1; attempt <= attempts; attempt += 1) {
        // 先问镜像：客户端读的就是带镜像前缀的地址，国内直连常常读不到或读到 CDN 旧内容。
        for (const url of [assetUrl('latest.yml'), directAssetUrl('latest.yml')]) {
            try {
                const response = await fetch(url, { headers: { 'Cache-Control': 'no-cache' } });
                if (response.ok) {
                    const version = readVersionFromMetadata(await response.text());
                    if (version) {
                        return version;
                    }
                }
            } catch {
                // 这一轮没读到，下面统一重试。
            }
        }
        if (attempt < attempts) {
            await new Promise((resolve) => setTimeout(resolve, delayMs));
        }
    }
    return null;
}

async function verifyOnline(version) {
    const online = await readJustPublishedVersion();
    if (!online) {
        fail(`校验失败：上传已完成，但 15 秒内读不到线上 latest.yml。自己开一次下载页确认：${forkConfig.releasesUrl}/tag/${tag}`);
    }
    if (online !== version) {
        fail(`线上版本是 ${online}，本地是 ${version}。GitHub 的 CDN 有时滞后，等几分钟再查。`);
    }
    log(`校验通过，线上版本 ${online}`);
    console.log(`\n发布完成：${version}\n下载页：${forkConfig.releasesUrl}/tag/${tag}`);
}

async function main() {
    const { version, url, metadataPath } = readLatestMetadata();
    const installer = path.join(RELEASE_DIR, url);
    const blockmap = `${installer}.blockmap`;
    // 安装包和 blockmap 先上，latest.yml 最后上：元数据一旦可见就指向一个已经传完的安装包，
    // 不会出现「查到新版本但下载 404」的窗口。
    const files = [installer, blockmap, metadataPath];
    log(`准备发布 ${version} 到 ${repo.owner}/${repo.repo}@${tag}${dryRun ? '（dry-run）' : ''}`);
    for (const file of files) {
        if (!existsSync(file)) {
            fail(`缺少文件 ${file}`);
        }
    }

    const online = dryRun ? null : await readOnlineVersion(version);
    if (online && compareVersions(version, online) <= 0) {
        fail(`线上已经是 ${online}，本地 ${version} 没有更大。版本号必须递增，否则已装用户收不到。`);
    }

    const release = await ensureRelease();
    for (const asset of release.assets ?? []) {
        if (isReplaceableAsset(asset.name)) {
            await deleteAsset(asset.id, asset.name);
        }
    }
    for (const file of files) {
        await uploadAsset(release.id, file);
    }
    if (!dryRun) {
        await verifyOnline(version);
    }
}

await main();
