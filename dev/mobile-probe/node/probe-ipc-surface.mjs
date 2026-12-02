// dev/mobile-probe/node/probe-ipc-surface.mjs
// 把 electron/preload.cjs 暴露给渲染层的接口，和 src/ 里真正用到的次数对起来，产出一张"手机端要重做哪些"的清单。
// 只读不写仓库代码；输出 Markdown 到 docs/mobile-host-surface.md，并在终端打一份摘要。
// 用法：node dev/mobile-probe/node/probe-ipc-surface.mjs [--check]

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '../../..');
const PRELOAD = path.join(REPO, 'electron/preload.cjs');
const SRC = path.join(REPO, 'src');
const OUT = path.join(REPO, 'docs/mobile-host-surface.md');

/**
 * 手机端的处置方式，按接口名归类。判据：
 *   rpc    —— 主进程里的纯逻辑/网络，手机端照搬一份 RPC 到本机 node 即可（数据往返都是 JSON）
 *   native —— 要用 Android 原生能力重做（文件选择、窗口、通知、前台服务、Keystore）
 *   drop   —— 桌面宿主概念，手机上不存在，直接不提供
 */
const DISPOSITION = [
    [/wallpaper/i, 'drop'],
    [/hifi/i, 'drop'],
    [/remoteControl|remote-control/i, 'drop'],
    [/stage|obs|discord/i, 'drop'],
    [/update|channel/i, 'drop'],
    [/thumbar|dock|tray|shortcut|systemMenu|alwaysOnTop|clickThrough|trafficLight/i, 'drop'],
    [/perfCheck|perf-check/i, 'drop'],
    [/acoustics|sceneScreen|scene-screen/i, 'drop'],
    [/lyricApi|lyric-api/i, 'drop'],
    [/voiceInput/i, 'drop'],
    [/alphaExport|videoExport|exportTake|karaokeExport/i, 'native'],
    [/minimize|maximize|restore|close|fullscreen|zoom|windowState|setBounds|getBounds/i, 'native'],
    [/pickFile|saveFile|showItemInFolder|openPath|trash|recycle|pathForFile|readFile|writeFile/i, 'native'],
    [/notification|badge|mediaSession/i, 'native'],
    [/safeStorage|keystore|encrypt/i, 'native'],
    [/download|transcode|ffmpeg/i, 'rpc'],
    [/mods|folium|source|netease|kugou|qq|videoBackground|bili/i, 'rpc'],
    [/download/i, 'rpc'],
];

// 关键字规则会误判的，点名纠正（只收确实看过的；改这里要让报告跟着重新生成）。
const OVERRIDES = {
    setNativeTheme: 'native',
    quitApp: 'native',
    openExternalUrl: 'native',
    setAppLocale: 'native',
    nativeBlurSupported: 'native',
    reportDevicePixelRatio: 'native',
    setWindowTransparentMode: 'native',
    getWindowTransparentMode: 'native',
    setPlaybackDisplaySleepBlockingActive: 'native',
    chooseSongDownloadDirectory: 'native',
    chooseCacheDirectory: 'native',
    openLegacyModelsFolder: 'native',
    debugOpenLogs: 'native',
    webUtils: 'native',
    updateTaskbarControls: 'drop',
    onTaskbarControl: 'drop',
    consumeWindowPlaybackHandoff: 'drop',
    submitWindowPlaybackHandoff: 'drop',
    onWindowPlaybackHandoffRequested: 'drop',
    getPlaybackSyncBridgeStatus: 'drop',
    onPlaybackSyncBridgeStatusChanged: 'drop',
};

const dispositionOf = (name) => {
    if (OVERRIDES[name]) return OVERRIDES[name];
    for (const [pattern, value] of DISPOSITION) if (pattern.test(name)) return value;
    return 'rpc';
};

const preloadSource = fs.readFileSync(PRELOAD, 'utf8');
const lines = preloadSource.split(/\r?\n/);

/** 解析 preload 的顶层成员：`name: (...) => ...` 与 `name: { ... }` 两种。 */
const parsePreload = () => {
    const entries = [];
    let currentGroup = null;
    let depth = 0;
    for (const line of lines) {
        const topLevel = /^ {4}(\w+):\s*(\(|\{)/.exec(line);
        const nested = /^ {8}(\w+):\s*(\(|\{)/.exec(line);
        if (topLevel) {
            depth = 1;
            // `x: (cb) => {` 是多行函数体，不是组；只有 `x: {` 才是组。
            if (topLevel[2] === '{' && !/=>/.test(line)) {
                currentGroup = { name: topLevel[1], group: true, methods: [], line: entries.length };
                entries.push(currentGroup);
            } else {
                currentGroup = null;
                entries.push({ name: topLevel[1], group: false, methods: [], line: entries.length });
            }
            continue;
        }
        if (nested && currentGroup) {
            currentGroup.methods.push(nested[1]);
        }
    }
    return entries;
};

/** 每个成员用到的 IPC 通道（invoke / send / on），用来判断它是"要主进程算"还是"只是读环境"。 */
const channelsByMember = () => {
    const channels = new Map();
    let current = null;
    let braceDepth = 0;
    for (const line of lines) {
        const topLevel = /^ {4}(\w+):/.exec(line);
        if (topLevel) current = topLevel[1];
        if (!current) continue;
        const found = [...line.matchAll(/ipcRenderer\.(invoke|send|on)\(\s*'([^']+)'/g)].map((match) => match[2]);
        if (found.length) {
            const set = channels.get(current) ?? new Set();
            for (const channel of found) set.add(channel);
            channels.set(current, set);
        }
        braceDepth += (line.match(/\{/g)?.length ?? 0) - (line.match(/\}/g)?.length ?? 0);
        if (braceDepth <= 0) braceDepth = 0;
    }
    return channels;
};

const walk = (dir, out = []) => {
    for (const name of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, name.name);
        if (name.isDirectory()) walk(full, out);
        else if (/\.(ts|tsx)$/.test(name.name)) out.push(full);
    }
    return out;
};

const srcFiles = walk(SRC);
const srcText = new Map(srcFiles.map((file) => [file, fs.readFileSync(file, 'utf8')]));

/** 用 `window.electron.<member>` / `electron?.</member>` 的出现次数当作"这个接口有多少地方在用"。 */
const usageOf = (member) => {
    const pattern = new RegExp(`electron\\??\\.${member}\\b`, 'g');
    let hits = 0;
    const files = [];
    for (const [file, text] of srcText) {
        const count = [...text.matchAll(pattern)].length;
        if (count) {
            hits += count;
            files.push(path.relative(REPO, file));
        }
    }
    return { hits, files };
};

const entries = parsePreload();
const channels = channelsByMember();

const rows = entries.map((entry) => {
    const usage = usageOf(entry.name);
    return {
        name: entry.name,
        group: entry.group,
        methods: entry.methods,
        channels: [...(channels.get(entry.name) ?? [])],
        hits: usage.hits,
        files: usage.files,
        disposition: dispositionOf(entry.name),
    };
});

const byDisposition = { rpc: [], native: [], drop: [] };
for (const row of rows) byDisposition[row.disposition].push(row);
const unused = rows.filter((row) => row.hits === 0);

const fmtList = (list) => (list.length ? list.join('、') : '—');

const report = `# 渲染层 ↔ 宿主 的接口面（手机端重做清单）

> 由 \`dev/mobile-probe/node/probe-ipc-surface.mjs\` 生成，别手改：跑 \`npm run probe:surface\` 重新生成。
> 数据源：\`electron/preload.cjs\`（暴露给渲染层的全部接口）+ \`src/\` 里的实际引用次数。
> 用途：决定手机端要重做多少东西——\`rpc\` 的搬一份到本机 Node，\`native\` 的写 Android 侧，\`drop\` 的直接不提供。

## 概览

| 处置 | 顶层接口 | 占全部 | 说明 |
| --- | --- | --- | --- |
${['rpc', 'native', 'drop'].map((key) => {
    const rowsOfKey = byDisposition[key];
    const used = rowsOfKey.filter((row) => row.hits > 0).length;
    const label = { rpc: '本机 Node 照搬', native: 'Android 原生重做', drop: '不提供' }[key];
    return `| \`${key}\` | ${rowsOfKey.length}（其中 ${used} 个在 \`src/\` 有引用） | ${Math.round((rowsOfKey.length / rows.length) * 100)}% | ${label} |`;
}).join('\n')}

- 顶层接口共 **${rows.length}** 个，其中 **${unused.length}** 个在 \`src/\` 里没有任何引用（可视为桌面遗留或只给模组用）。
- 渲染层真正会碰到的：**${rows.filter((row) => row.hits > 0).length}** 个。
- 分类是关键字规则 + 一份点名纠正表（脚本里的 \`OVERRIDES\`）；它给出的是工作量级与优先级，不是逐条最终裁决。
- **\`drop\` 里还有 ${byDisposition.drop.filter((row) => row.hits > 0).length} 个在 \`src/\` 里被引用**——这正是必须先做能力表（\`capabilities\`）的原因：接口不提供之后，界面要"明确说不支持"，而不是静默失败。

## 要照搬的（rpc）

| 接口 | 通道数 | src 引用 | 用在哪 |
| --- | --- | --- | --- |
${byDisposition.rpc
    .sort((a, b) => b.hits - a.hits)
    .map((row) => `| \`${row.name}\`${row.group ? '（组）' : ''} | ${row.channels.length} | ${row.hits} | ${fmtList(row.files.slice(0, 3).map((file) => `\`${file}\``))}${row.files.length > 3 ? ' …' : ''} |`)
    .join('\n')}

## 要写 Android 原生的（native）

| 接口 | src 引用 | 为什么要重做 |
| --- | --- | --- |
${byDisposition.native
    .sort((a, b) => b.hits - a.hits)
    .map((row) => `| \`${row.name}\`${row.group ? '（组）' : ''} | ${row.hits} | 文件/窗口/通知/加密这类宿主能力，Electron 的实现在 Android 上没有对应物 |`)
    .join('\n')}

## 不提供的（drop）

${byDisposition.drop.map((row) => `- \`${row.name}\`${row.group ? '（组）' : ''}　src 引用 ${row.hits}`).join('\n')}

## 在 src 里没人用的

${unused.length ? unused.map((row) => `- \`${row.name}\`${row.group ? '（组）' : ''}（通道 ${row.channels.length} 个）`).join('\n') : '（无）'}
`;

fs.writeFileSync(OUT, report);

const summary = [
    `顶层接口 ${rows.length} 个：rpc ${byDisposition.rpc.length} / native ${byDisposition.native.length} / drop ${byDisposition.drop.length}`,
    `src 里没有任何引用的：${unused.length} 个`,
    `报告：${path.relative(REPO, OUT)}`,
];
console.log(summary.join('\n'));

if (process.argv.includes('--check')) {
    process.exitCode = 0;
}
