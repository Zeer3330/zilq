// CDP 控制工具：连接调试模式的 Folia（CDP 端口 9223），对页面求值 / 真实点击 / 按键 / 读状态。
// 用法（在仓库根目录执行）：
//   node launcher/cdp.mjs list                       列出可调试 target
//   node launcher/cdp.mjs eval "表达式"              在 Folia 页面求值（Promise 自动 await）
//   node launcher/cdp.mjs click "选择器"             真实鼠标点击（对 React/pointer 事件有效）
//   node launcher/cdp.mjs click-text "文本"          按可见文本点击（先找 option/button 等可点元素）
//   node launcher/cdp.mjs key "Escape"               按一个键（Playwright 键名基础）
//   node launcher/cdp.mjs raw "表达式"               返回完整 CDP result
//   node launcher/cdp.mjs call "方法" '{"json":...}' 直接发任意 CDP 方法
//   node launcher/cdp.mjs shot [选择器] [输出路径]    截图（给选择器就裁它周围 24px，2 倍像素）
//   node launcher/cdp.mjs ws <url> "表达式"          对指定 target 求值
// 默认选 url 含 localhost:3000 的页面 target；手机预览用 --match 127.0.0.1:4174；--devtools 选 DevTools 窗口。
// 端口可用 FOLIA_CDP_PORT 覆盖。
import http from 'node:http';
import fs from 'node:fs/promises';

const PORT = Number(process.env.FOLIA_CDP_PORT ?? 9223);
// 默认找桌面版页面；手机预览窗口用 --match 127.0.0.1:4174 指过去。
const rawArg = process.argv.slice(2);
const matchAt = rawArg.indexOf('--match');
const MATCH = matchAt >= 0 ? rawArg[matchAt + 1] : 'localhost:3000';
const arg = matchAt >= 0 ? [...rawArg.slice(0, matchAt), ...rawArg.slice(matchAt + 2)] : rawArg;
if (arg.length === 0) { console.error('用法见文件头注释'); process.exit(2); }
let cmd = arg[0];
const isDevtools = cmd === '--devtools';
if (isDevtools) { cmd = arg[1]; arg.splice(1, 1); }

function getJson(path) {
    return new Promise((resolve, reject) => {
        http.get({ host: '127.0.0.1', port: PORT, path }, (res) => {
            let data = '';
            res.on('data', c => data += c);
            res.on('end', () => { try { resolve(JSON.parse(data)); } catch (e) { reject(e); } });
        }).on('error', reject);
    });
}

// 打开 WebSocket，发多条命令，逐条拿结果
async function withCdp(wsUrl, fn) {
    return new Promise((resolve, reject) => {
        const ws = new WebSocket(wsUrl);
        let nextId = 0;
        const pending = new Map();
        const timer = setTimeout(() => { try { ws.close(); } catch {} reject(new Error('CDP 超时')); }, 20000);
        const call = (method, params = {}) => new Promise((res, rej) => {
            const id = ++nextId;
            pending.set(id, { res, rej });
            ws.send(JSON.stringify({ id, method, params }));
        });
        ws.onmessage = (ev) => {
            const msg = JSON.parse(ev.data);
            if (msg.id && pending.has(msg.id)) {
                const { res, rej } = pending.get(msg.id);
                pending.delete(msg.id);
                msg.error ? rej(new Error(JSON.stringify(msg.error))) : res(msg.result);
            }
        };
        ws.onerror = (e) => { clearTimeout(timer); reject(new Error('WebSocket 错误：' + (e.message || 'unknown'))); };
        ws.onopen = async () => {
            try { resolve(await fn(call)); }
            catch (e) { reject(e); }
            finally { clearTimeout(timer); ws.close(); }
        };
    });
}

const evalExpr = (call, expression) => call('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });

function printResult(cmd, result) {
    if (cmd === 'raw' || cmd === 'call' || cmd === 'shot') { console.log(JSON.stringify(result, null, 2)); return; }
    if (result?.exceptionDetails) {
        const ex = result.exceptionDetails;
        console.error('异常：' + (ex.exception?.description || ex.text));
        process.exitCode = 1; return;
    }
    const r = result?.result;
    if (r?.type === 'undefined') console.log('undefined');
    else console.log(typeof r?.value === 'string' ? r.value : JSON.stringify(r?.value ?? r?.description ?? r, null, 2));
}

try {
    const targets = await getJson('/json/list');
    if (cmd === 'list') {
        targets.forEach((t, i) => console.log(`${i} | ${t.type} | ${t.title} | ${t.url}\n   ${t.webSocketDebuggerUrl}`));
        process.exit(0);
    }
    const pick = (t) => isDevtools
        ? t.url.startsWith('devtools://')
        : t.type === 'page' && t.url.includes(MATCH);
    let target;
    if (cmd === 'ws') {
        target = targets.find(t => t.webSocketDebuggerUrl === arg[1]);
        if (!target) { console.error('找不到该 webSocketDebuggerUrl'); process.exit(2); }
    } else {
        target = targets.find(pick);
        if (!target) { console.error('找不到 Folia 页面 target（确认调试程序已启动且带 CDP 端口 ' + PORT + '）'); process.exit(2); }
    }

    const expression = cmd === 'ws' ? arg[2] : arg[1];
    const output = await withCdp(target.webSocketDebuggerUrl, async (call) => {
        if (cmd === 'eval' || cmd === 'ws' || cmd === 'raw') return evalExpr(call, expression);
        if (cmd === 'call') return call(arg[1], arg[2] ? JSON.parse(arg[2]) : {});
        if (cmd === 'shot') {
            const selector = arg[1];
            const out = arg[2] || 'launcher/shot.png';
            let clip;
            if (selector) {
                const boxRes = await evalExpr(call, `(()=>{const e=document.querySelector(${JSON.stringify(selector)});if(!e)return null;const r=e.getBoundingClientRect();return {x:r.left,y:r.top,width:r.width,height:r.height}})()`);
                const box = boxRes.result?.value;
                if (!box) throw new Error('找不到元素：' + selector);
                clip = { x: Math.max(0, box.x - 24), y: Math.max(0, box.y - 24), width: box.width + 48, height: box.height + 48, scale: 2 };
            }
            const shot = await call('Page.captureScreenshot', clip ? { format: 'png', clip } : { format: 'png' });
            await fs.writeFile(out, Buffer.from(shot.data, 'base64'));
            return { saved: out, clip: clip ?? 'viewport' };
        }
        if (cmd === 'click' || cmd === 'click-text') {
            const expr = cmd === 'click'
                ? `(()=>{const e=document.querySelector(${JSON.stringify(arg[1])});if(!e)return null;const r=e.getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2}})()`
                : `(()=>{const t=${JSON.stringify(arg[1])};const cands=[...document.querySelectorAll('[role=option],button,[role=menuitem],a')];const e=cands.find(x=>x.textContent?.includes(t));if(!e)return null;const r=e.getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2}})()`;
            const posRes = await evalExpr(call, expr);
            const pos = posRes.result?.value;
            if (!pos) throw new Error('找不到可点击元素：' + arg[1]);
            await call('Input.dispatchMouseEvent', { type: 'mousePressed', x: pos.x, y: pos.y, button: 'left', clickCount: 1 });
            await call('Input.dispatchMouseEvent', { type: 'mouseReleased', x: pos.x, y: pos.y, button: 'left', clickCount: 1 });
            return { clickedAt: pos, result: 'ok' };
        }
        if (cmd === 'key') {
            const keyMap = { Escape: { key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 }, Enter: { key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 } };
            const k = keyMap[arg[1]] || { key: arg[1], code: arg[1], windowsVirtualKeyCode: arg[1].length === 1 ? arg[1].toUpperCase().charCodeAt(0) : 0 };
            await call('Input.dispatchKeyEvent', { type: 'keyDown', ...k });
            await call('Input.dispatchKeyEvent', { type: 'keyUp', ...k });
            return { key: arg[1], result: 'ok' };
        }
        throw new Error('未知命令：' + cmd);
    });
    printResult(cmd, output);
} catch (e) {
    console.error('CDP 执行失败：' + e.message);
    process.exit(1);
}
