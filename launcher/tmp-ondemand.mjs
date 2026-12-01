import { chromium } from 'playwright';
const b = await chromium.connectOverCDP('http://127.0.0.1:9223');
const ctx = b.contexts()[0];
const app = ctx.pages().find(p => p.url().includes('localhost:3000'));
const song = { id: 'kg:f72ceea6af65b3c1187da746dbbf56fb', title: '如果', artists: [{ id: '0', name: '极光类型' }], album: { id: '', name: '如果' }, durationMs: 185000, sourceRef: { kind: 'online', providerId: 'lxmusic', mediaId: 'kg:f72ceea6af65b3c1187da746dbbf56fb', providerData: { platform: 'kg' } } };
const cnt = () => ctx.pages().filter(p => p.url().includes('lx-sandbox')).length;
const run = async (name, args) => {
  const t = Date.now();
  const r = await app.evaluate(([n, a]) => window.electron.mods.invokeModRpc('lxmusic', n, a).then(e => e.result), [name, args]);
  return { ms: Date.now() - t, ok: r.ok, n: r.data?.length, windows: await cnt() };
};
console.log('idleWindows', await cnt());
console.log('qualities', JSON.stringify([await run('downloadQualities', [song]), await run('downloadQualities', [song]), await run('downloadQualities', [song])]));
console.log('audio', JSON.stringify(await run('audio', [song, 'hires'])));
console.log('finalWindows', await cnt());
process.exit(0);
