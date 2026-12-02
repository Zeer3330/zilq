// dev/mobile/hostApi.mjs
// 从 electron/preload.cjs 抽出「渲染层能调的全部宿主接口」，写成 shared/hostApi.json。
// 手机端的 node dispatcher 与渲染层的 RPC 垫片都按这份表注册，避免两处各写一份清单然后对不上。
// 只读 preload，不改变桌面行为；preload 改了跑 `npm run hostapi` 重新生成，CI 用 `--check` 防漂。
//
// 用法：
//   node dev/mobile/hostApi.mjs           生成 shared/hostApi.json
//   node dev/mobile/hostApi.mjs --check   只比对，不一致时退出码 1

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '../..');
const PRELOAD = path.join(REPO, 'electron/preload.cjs');
const OUT = path.join(REPO, 'shared/hostApi.json');

const source = fs.readFileSync(PRELOAD, 'utf8');
const lines = source.split(/\r?\n/);

/** 顶层成员（4 空格缩进）与组内方法（8 空格缩进）的声明行。 */
const TOP = /^ {4}(\w+):\s*(?:\(([^)]*)\)\s*=>|\{)/;
// 组内方法的缩进不统一（大多是 8，webUtils 是 6），放宽到 5–12 个空格。
const NESTED = /^ {5,12}(\w+):\s*(?:\(([^)]*)\)\s*=>|\{)/;

const arityOf = (params) => {
    if (params === undefined) return null;
    const text = params.trim();
    if (!text) return 0;
    // 跳过解构里的逗号：只在括号层级为 0 处数。
    let depth = 0;
    let count = 1;
    for (const char of text) {
        if (char === '{' || char === '[' || char === '(') depth += 1;
        else if (char === '}' || char === ']' || char === ')') depth -= 1;
        else if (char === ',' && depth === 0) count += 1;
    }
    return count;
};

const makeEntry = (name, params, level) => ({
    path: name,
    level,
    arity: arityOf(params),
    kind: 'local',
    channel: null,
    channels: [],
    registersListener: false,
    returnsUnsubscribe: false,
});

const entries = [];
let current = null; // 正在收集的条目（顶层函数，或组内方法）
let currentGroup = null; // 组的条目，组内方法的容器
let groupDepth = 0;

const flush = () => {
    if (!current) return;
    current.channels = [...new Set(current.channels)];
    if (current.channels.length > 0) {
        const invoke = current.channels.find((channel) => channel.startsWith(current.channelKind?.invoke ?? '\0'));
        current.kind = invoke ? 'invoke' : (current.listenerChannel ? 'events' : 'send');
        current.channel = current.channels[0];
    }
    entries.push(current);
    current = null;
};

for (const line of lines) {
    const top = TOP.exec(line);
    if (top) {
        flush();
        // `x: (cb) => {` 是函数（多行体），不是组；只有 `x: {` 才是组。
        const isGroup = !/=>/.test(line) && /\{\s*$/.test(line);
        currentGroup = isGroup ? makeEntry(top[1], undefined, 1) : null;
        if (isGroup) {
            currentGroup.kind = 'group';
            entries.push(currentGroup);
            groupDepth = 0;
        } else {
            current = makeEntry(top[1], top[2], 1);
        }
        // 不 continue：函数成员的通道就写在声明那一行上（`x: () => ipcRenderer.invoke('...')`），
        // 要走下面同一段扫描，否则整个表会一个通道都抽不到。
        if (isGroup) continue;
    }

    const nested = currentGroup ? NESTED.exec(line) : null;
    if (nested) {
        flush();
        current = makeEntry(`${currentGroup.path}.${nested[1]}`, nested[2], 2);
        // 同上：组内方法的通道也常写在声明那一行，不能 continue。
    }

    if (!current) continue;
    // 通道：invoke / send / on 三种写法都在同一行里定位。
    for (const match of line.matchAll(/ipcRenderer\.(invoke|send|on)\(\s*'([^']+)'/g)) {
        current.channels.push(match[2]);
        if (match[1] === 'invoke') current.channelKind = { ...(current.channelKind ?? {}), invoke: match[2] };
        if (match[1] === 'on') current.listenerChannel = match[2];
    }
    if (/ipcRenderer\.on\(/.test(line)) current.registersListener = true;
    if (/removeListener\(/.test(line)) current.returnsUnsubscribe = true;
    if (currentGroup) groupDepth += 0;
}

flush();

// 清理内部辅助字段，按 path 排序输出。
for (const entry of entries) {
    delete entry.channelKind;
    delete entry.listenerChannel;
}
entries.sort((a, b) => a.path.localeCompare(b.path));

const payload = {
    _generated: '由 dev/mobile/hostApi.mjs 从 electron/preload.cjs 生成，不要手改（npm run hostapi）',
    version: 1,
    counts: {
        total: entries.length,
        groups: entries.filter((entry) => entry.kind === 'group').length,
        methods: entries.filter((entry) => entry.kind !== 'group').length,
        invoke: entries.filter((entry) => entry.kind === 'invoke').length,
        send: entries.filter((entry) => entry.kind === 'send').length,
        events: entries.filter((entry) => entry.kind === 'events').length,
        local: entries.filter((entry) => entry.kind === 'local').length,
    },
    entries,
};

const text = `${JSON.stringify(payload, null, 2)}\n`;

if (process.argv.includes('--check')) {
    const existing = fs.existsSync(OUT) ? fs.readFileSync(OUT, 'utf8') : '';
    if (existing !== text) {
        console.error('[hostapi] shared/hostApi.json 与 preload 不一致，跑 npm run hostapi 重新生成');
        process.exitCode = 1;
    } else {
        console.log(`[hostapi] 一致：${payload.counts.methods} 个方法 / ${payload.counts.groups} 个组`);
    }
} else {
    fs.mkdirSync(path.dirname(OUT), { recursive: true });
    fs.writeFileSync(OUT, text);
    const { counts } = payload;
    console.log(`[hostapi] 写入 ${path.relative(REPO, OUT)}：${counts.total} 项（组 ${counts.groups}、方法 ${counts.methods}）`);
    console.log(`[hostapi] 按调用方式：invoke ${counts.invoke} / send ${counts.send} / 事件订阅 ${counts.events} / 本地 ${counts.local}`);
}
