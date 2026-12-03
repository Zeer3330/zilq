'use strict';

const { createBiliClient, absoluteCover } = require('./biliClient.cjs');
const { createBiliCache } = require('./biliCache.cjs');
const { createBiliProxy } = require('./biliProxy.cjs');
const { createBiliCredential } = require('./biliCredential.cjs');
const { createBiliLogin } = require('./biliLogin.cjs');
const { qnOf } = require('./biliTrack.cjs');

// electron/videoBackground/index.cjs
// 「视频背景」的主进程部分：把客户端、缓存、代理、登录组装起来，导出 IPC 处理函数表。
// main.cjs 负责用 firstParty 守卫逐个注册，并登记到 dev/dedicatus/ipcChannels.mjs（D605）。

/** resolveMv 最多试几个候选：第一名取不到流时顺着往下试。 */
const MAX_TRIES = 5;

/**
 * @param {{app: import('electron').App, safeStorage: Electron.SafeStorage, log?: Function}} options
 */
const createVideoBackground = ({ app, safeStorage, log = () => {} }) => {
    const credential = createBiliCredential({ app, safeStorage, log });
    const client = createBiliClient({ getCookie: async () => credential.getCookie() });
    const cache = createBiliCache({ app });
    const proxy = createBiliProxy({ log });
    const login = createBiliLogin({ client, log });

    // 缓存位置只看 cacheSpec（mode/path）。cacheMode 是「存不存」的策略（off/picked/best），
    // 两者别混：混了会把 'best' 当成存放位置，用户选的自定义目录就被忽略。
    const cacheSpecOf = (input) => ({
        mode: String(input?.cacheSpec?.mode || input?.cacheDirMode || 'auto'),
        path: String(input?.cacheSpec?.path || input?.cacheDirPath || ''),
    });

    /** 主进程统一的返回值：失败也带一句话，界面直接显示。 */
    const fail = (message) => ({ ok: false, error: message || 'unknown' });

    const account = async () => {
        const session = await client.getSession(true);
        return {
            loggedIn: Boolean(session.loggedIn),
            uname: session.uname || '',
            vip: Boolean(session.vip),
            hasCookie: Boolean(session.hasUserCookie),
        };
    };

    /**
     * 给一首歌找 MV。顺序：本地缓存（优先本地时）→ 指定 BV → 搜索按匹配度试前几条。
     * 结果里的 url 是本地代理地址，页面直接放进 <video>。
     */
    const resolveMv = async (input = {}) => {
        const title = String(input.title || '');
        const artist = String(input.artist || '');
        const durationMs = Number(input.durationMs) || 0;
        const spec = cacheSpecOf(input);
        const port = await proxy.start();
        const baseUrl = `http://127.0.0.1:${port}`;
        const preferLocal = input.preferLocal !== false;
        const pinnedBvid = String(input.bvid || '');

        if (preferLocal && !pinnedBvid) {
            try {
                const hit = cache.findCached(spec, { title, artist });
                if (hit) {
                    return {
                        ok: true,
                        video: {
                            url: `${baseUrl}${proxy.registerLocal(hit.videoPath)}`,
                            bvid: hit.bvid,
                            title: hit.title || title,
                            author: hit.author || artist,
                            cover: hit.cover || '',
                            durationSec: hit.durationSec || 0,
                            fromCache: true,
                        },
                        candidates: [],
                    };
                }
            } catch (error) {
                log('[videoBackground] 读本地缓存失败', error);
            }
        }

        // 指定了 BV（用户手选过的）就先试它，取不到流再回到搜索。
        const pinned = pinnedBvid
            ? [{ bvid: pinnedBvid, title, author: '', pic: '', duration: 0 }]
            : [];

        let candidates = [];
        try {
            const keyword = input.keyword
                ? String(input.keyword)
                : [title, artist].filter(Boolean).join(' ');
            const searched = await client.searchCandidates({
                keyword,
                title,
                artist,
                durationMs,
                ignoreCase: input.ignoreCase !== false,
            });
            candidates = searched.candidates;
            // 「歌名 + 歌手」搜不到时退一步只搜歌名（原模组也是这样），否则一些冷门歌永远找不到。
            if (!candidates.length && artist && !input.keyword) {
                const byTitle = await client.searchCandidates({
                    keyword: title,
                    title,
                    artist,
                    durationMs,
                    ignoreCase: input.ignoreCase !== false,
                });
                candidates = byTitle.candidates;
            }
        } catch (error) {
            log('[videoBackground] 搜索失败', error);
            if (!pinned.length) return fail(String(error && error.message) || 'search-failed');
        }

        // 只拿歌名真的命中的候选：风控时 B 站会回一批与本歌无关的结果，那种第一名宁可不出画面，
        // 也不能把一首不相干的视频铺到播放页上（界面上会提示「没找到」，用户可以从候选里手选）。
        const matched = candidates.filter((candidate) => candidate.nameHit);
        const usable = pinned.length ? pinned : matched;
        if (!usable.length) return fail(candidates.length ? 'no-match' : 'no-candidate');

        // 时长差太多的顺手排到后面：同名不同曲（伴奏、串烧、混剪）往往差好几分钟。
        const durationSec = durationMs > 0 ? durationMs / 1000 : 0;
        const ranked = [...usable]
            .sort((a, b) => {
                const offA = durationSec && a.durationSec ? Math.abs(a.durationSec - durationSec) : 0;
                const offB = durationSec && b.durationSec ? Math.abs(b.durationSec - durationSec) : 0;
                return (offA > 90 ? 1 : 0) - (offB > 90 ? 1 : 0);
            })
            .slice(0, MAX_TRIES);

        if (pinnedBvid) {
            try {
                const hit = cache.findCached(spec, { bvid: pinnedBvid });
                if (hit) {
                    return {
                        ok: true,
                        video: {
                            url: `${baseUrl}${proxy.registerLocal(hit.videoPath)}`,
                            bvid: hit.bvid,
                            title: hit.title || title,
                            author: hit.author || '',
                            cover: hit.cover || '',
                            durationSec: hit.durationSec || 0,
                            fromCache: true,
                        },
                        candidates,
                    };
                }
            } catch (error) {
                log('[videoBackground] 读本地缓存失败', error);
            }
        }

        const qn = qnOf(input.quality);
        for (const candidate of ranked) {
            try {
                const meta = await client.getVideoMeta(candidate.bvid);
                const urls = await client.getPlayUrls(candidate.bvid, meta.cid, qn);
                const remote = urls.video ? urls.video.url : urls.durl;
                if (!remote) continue;

                const video = {
                    url: '',
                    bvid: candidate.bvid,
                    title: meta.title || candidate.title || title,
                    author: meta.author || candidate.author || '',
                    cover: absoluteCover(meta.cover || candidate.cover || ''),
                    durationSec: meta.durationSec || Number(candidate.durationSec) || 0,
                    fromCache: false,
                    // durl 是含音轨的整段 mp4，播放时必须静音；DASH 视频轨本身没有音轨。
                    muted: Boolean(urls.durl && !urls.video),
                    quality: urls.video
                        ? { id: urls.video.id, width: urls.video.width, height: urls.video.height, codecid: urls.video.codecid }
                        : null,
                };

                // 「自动存匹配度最高的」：只有命中第一名时落盘，后面的候选手选时才存。
                if (input.cacheMode === 'best' && candidate === ranked[0]) {
                    try {
                        const saved = await cache.save(spec, { ...video, url: remote });
                        if (Number(input.cacheLimitMb) > 0) {
                            cache.prune(spec, Number(input.cacheLimitMb) * 1024 * 1024);
                        }
                        return {
                            ok: true,
                            video: {
                                ...video,
                                url: `${baseUrl}${proxy.registerLocal(saved.videoPath)}`,
                                fromCache: true,
                            },
                            candidates,
                        };
                    } catch (error) {
                        log('[videoBackground] 缓存视频失败，改播直链', error);
                    }
                }

                // 主地址会落到要 302 的镜像、也可能单独 403：把同一条轨的备用地址一起交给代理。
                video.url = `${baseUrl}${proxy.registerRemote(remote, null, urls.video ? urls.video.backupUrl : [])}`;
                return { ok: true, video, candidates };
            } catch (error) {
                log(`[videoBackground] 候选 ${candidate.bvid} 取流失败`, error);
            }
        }

        return fail('no-playable-source');
    };

    // 只透传播流真正需要的头。任意 Cookie/Authorization 一概不带：firstParty 只挡住别的窗口，
    // 窗口里的脚本拿不到，但也不能让它借这个通道把凭据发到第三方地址。
    const PROXY_HEADERS = new Set(['referer', 'user-agent', 'origin', 'accept']);
    const safeHeadersOf = (headers) => {
        if (!headers || typeof headers !== 'object' || Array.isArray(headers)) return {};
        return Object.fromEntries(Object.entries(headers)
            .filter(([name, value]) => PROXY_HEADERS.has(name.toLowerCase()) && typeof value === 'string' && value.length <= 4096)
            .slice(0, 8));
    };

    /**
     * 音乐平台音源在渲染层经 omni 取到直链后交这里注册，页面只拿到本地代理地址。
     * 直链本身不进 <video>：各家有防盗链头，且地址有时效，交给已有的代理统一透传。
     */
    const registerRemote = async (input = {}) => {
        const url = String(input.url || '').trim();
        let parsed;
        try {
            parsed = new URL(url);
        } catch {
            return fail('bad-url');
        }
        if (!['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password) return fail('bad-url');
        const port = await proxy.start();
        return { ok: true, url: `http://127.0.0.1:${port}${proxy.registerRemote(url, safeHeadersOf(input.headers), input.backupUrls)}` };
    };

    /** 自由搜索：只出候选列表，不取流。 */
    const searchMv = async (input = {}) => {
        try {
            const result = await client.searchCandidates(input);
            return result;
        } catch (error) {
            log('[videoBackground] 搜索候选失败', error);
            return { ok: false, error: String((error && error.message) || 'search-failed'), candidates: [] };
        }
    };

    const cacheStats = (input = {}) => {
        try {
            return { ok: true, ...cache.stats(cacheSpecOf(input)) };
        } catch (error) {
            return { ok: false, error: String((error && error.message) || 'cache-failed'), count: 0, bytes: 0, dir: '', items: [] };
        }
    };

    const cacheClear = (input = {}) => {
        try {
            const removed = cache.clear(cacheSpecOf(input));
            return { ok: true, removed, ...cache.stats(cacheSpecOf(input)) };
        } catch (error) {
            return { ok: false, error: String((error && error.message) || 'cache-failed'), removed: 0 };
        }
    };

    const cacheRemove = (input = {}) => {
        try {
            const removed = cache.remove(cacheSpecOf(input), {
                bvid: String(input.bvid || ''),
                title: String(input.title || ''),
                artist: String(input.artist || ''),
            });
            return { ok: removed, ...cache.stats(cacheSpecOf(input)) };
        } catch (error) {
            return { ok: false, error: String((error && error.message) || 'cache-failed') };
        }
    };

    /** 手选的那条存下来（「只存我手选的」那条路）。 */
    const cacheVideo = async (input = {}) => {
        const bvid = String(input.bvid || '').trim();
        if (!/^BV[0-9A-Za-z]{8,12}$/.test(bvid)) return fail('bad-bvid');
        const spec = cacheSpecOf(input);
        try {
            if (cache.has(spec, bvid)) return { ok: true, cached: true, already: true, ...cache.stats(spec) };
            const meta = await client.getVideoMeta(bvid);
            const urls = await client.getPlayUrls(bvid, meta.cid, qnOf(input.quality || '1080p'));
            if (!urls.video) return fail('no-video-track');
            await cache.save(spec, {
                bvid,
                url: urls.video.url,
                title: String(input.title || meta.title || ''),
                artist: String(input.artist || ''),
                author: meta.author,
                cover: absoluteCover(meta.cover),
                durationSec: meta.durationSec,
                quality: { id: urls.video.id, width: urls.video.width, height: urls.video.height, codecid: urls.video.codecid },
            });
            if (Number(input.cacheLimitMb) > 0) cache.prune(spec, Number(input.cacheLimitMb) * 1024 * 1024);
            return { ok: true, cached: true, ...cache.stats(spec) };
        } catch (error) {
            log('[videoBackground] 下载视频失败', error);
            return fail(String((error && error.message) || 'download-failed'));
        }
    };

    const saveCookie = async (input = {}) => {
        const cookie = String(input.cookie || '').trim();
        if (!cookie) return fail('empty-cookie');
        const saved = credential.save(cookie);
        const state = await login.verify();
        return { ok: true, persistent: saved.persistent, ...state };
    };

    const qrGenerate = async () => {
        try {
            return { ok: true, ...(await login.generate()) };
        } catch (error) {
            log('[videoBackground] 申请登录二维码失败', error);
            return fail(String((error && error.message) || 'qr-failed'));
        }
    };

    const qrPoll = async (input = {}) => {
        try {
            const result = await login.poll(input.key);
            if (result.state === 'confirmed' && result.cookie) {
                const saved = credential.save(result.cookie);
                const state = await login.verify();
                return { state: 'confirmed', persistent: saved.persistent, account: state };
            }
            return result;
        } catch (error) {
            log('[videoBackground] 轮询登录二维码失败', error);
            return { state: 'error', message: String((error && error.message) || 'qr-failed') };
        }
    };

    const logout = () => {
        credential.clear();
        return { ok: true };
    };

    return {
        dispose: () => proxy.close(),
        handlers: {
            'video-background-resolve': (event, input) => resolveMv(input),
            'video-background-search': (event, input) => searchMv(input),
            'video-background-register-remote': (event, input) => registerRemote(input),
            'video-background-account': () => account(),
            'video-background-cache-stats': (event, input) => cacheStats(input),
            'video-background-cache-clear': (event, input) => cacheClear(input),
            'video-background-cache-remove': (event, input) => cacheRemove(input),
            'video-background-cache-video': (event, input) => cacheVideo(input),
            'video-background-save-cookie': (event, input) => saveCookie(input),
            'video-background-qr': () => qrGenerate(),
            'video-background-qr-poll': (event, input) => qrPoll(input),
            'video-background-logout': () => logout(),
        },
    };
};

module.exports = { createVideoBackground };
