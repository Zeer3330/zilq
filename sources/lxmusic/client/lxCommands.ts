import type { FoliumCommandDef, FoliumLabel, FoliumRegistryHandle } from '@folia/folium';
import { LxImportFailed } from './lxTransport';
import type { LxState, LxTransport } from './lxTransport';

// sources/lxmusic/client/lxCommands.ts
// 洛雪音源的脚本管理：四条命令（命令面板和模组面板里这个模组的那一行），不另造界面。
// 「切换」「移除」「搜索平台」的选项来自脚本库的状态，状态变了就把命令重新登记一遍。
// 命令的名字是 FoliumLabel（各语言都写在这里）；运行后的提示走模组的语言表。

const label = (zh: string, en: string, id: string, vi: string): FoliumLabel => ({ 'zh-CN': zh, en, in: id, vi });
const plain = (text: string): FoliumLabel => ({ 'zh-CN': text, en: text, in: text, vi: text });

const PLATFORM_LABELS: Record<string, FoliumLabel> = {
    kw: label('酷我', 'Kuwo', 'Kuwo', 'Kuwo'),
    kg: label('酷狗', 'Kugou', 'Kugou', 'Kugou'),
    tx: label('QQ 音乐', 'QQ Music', 'QQ Music', 'QQ Music'),
    wy: label('网易云', 'NetEase', 'NetEase', 'NetEase'),
};
/** 「四家一起搜」在搜索范围里的值。 */
const ALL_PLATFORMS = 'all';
const ALL_PLATFORMS_LABEL = label('全部（四家一起）', 'All four at once', 'Keempatnya sekaligus', 'Cả bốn cùng lúc');

export interface LxCommandsEnv {
    transport: LxTransport;
    register(def: FoliumCommandDef): FoliumRegistryHandle;
    translate(key: string, params?: Record<string, string | number>): string;
    /** 脚本库的状态变了（导入、切换、移除、换平台之后）。 */
    onState(state: LxState): void;
}

const scriptLabel = (script: LxState['scripts'][number]): FoliumLabel => (
    plain(script.version ? `${script.name} (${script.version})` : script.name)
);

/** 登记命令；回一个「状态变了，重新登记」的函数。 */
export const createLxCommands = (env: LxCommandsEnv): ((state: LxState) => void) => {
    let dynamic: FoliumRegistryHandle[] = [];
    const apply = (state: LxState) => {
        env.onState(state);
        return state;
    };

    env.register({
        id: 'import-script',
        label: label('洛雪音源：导入自定义源脚本…', 'LX Music Source: Import a custom source script…', 'LX Music Source: Impor skrip sumber kustom…', 'LX Music Source: Nhập tập lệnh nguồn tùy chỉnh…'),
        description: label(
            '选一个洛雪「自定义源」脚本文件。脚本是第三方代码，来源由你自己负责。',
            'Pick an LX Music “custom source” script file. The script is third-party code; where it comes from is your responsibility.',
            'Pilih berkas skrip “sumber kustom” LX Music. Skrip adalah kode pihak ketiga; asal-usulnya menjadi tanggung jawab Anda.',
            'Chọn tệp tập lệnh “nguồn tùy chỉnh” của LX Music. Tập lệnh là mã của bên thứ ba; bạn tự chịu trách nhiệm về nguồn gốc của nó.',
        ),
        keywords: ['lx', 'lxmusic', '洛雪', 'script', '脚本', '音源'],
        async run() {
            try {
                const state = await env.transport.request<LxState | null>('importScript');
                if (!state) return { message: env.translate('import.cancelled') };
                apply(state);
                const added = state.scripts.find(script => script.id === state.activeId);
                return { message: env.translate('import.done', { name: added?.name ?? '' }) };
            } catch (error) {
                if (error instanceof LxImportFailed) return { message: env.translate(`import.failed.${error.reason}`) || env.translate('import.failed.load-failed') };
                throw error;
            }
        },
    });

    // 从链接导入：命令面板打开参数表单（「自定义源导入器」），粘地址、可选镜像，再 Run。
    env.register({
        id: 'import-script-url',
        label: label(
            '洛雪音源：从链接导入自定义源脚本',
            'LX Music Source: Import a custom source script from a link',
            'LX Music Source: Impor skrip sumber kustom dari tautan',
            'LX Music Source: Nhập tập lệnh nguồn tùy chỉnh từ liên kết',
        ),
        description: label(
            '自定义源导入器：粘贴脚本的下载地址（例如 raw.githubusercontent.com 上的 .js），导入后立即生效；GitHub 的地址可以走下面的镜像加速。',
            'Custom source importer: paste the script’s download address (a .js on raw.githubusercontent.com, say). It takes effect once imported; GitHub addresses can go through the mirror below.',
            'Pengimpor sumber kustom: tempel alamat unduhan skrip (mis. .js di raw.githubusercontent.com); skrip berlaku setelah diimpor; alamat GitHub bisa lewat mirror di bawah.',
            'Trình nhập nguồn tùy chỉnh: dán địa chỉ tải tập lệnh (ví dụ tệp .js trên raw.githubusercontent.com); tập lệnh có hiệu lực ngay sau khi nhập; địa chỉ GitHub có thể đi qua máy chủ gương bên dưới.',
        ),
        keywords: ['lx', 'lxmusic', '洛雪', 'script', '脚本', 'url', 'link', '链接', 'github', '镜像', 'mirror'],
        params: [
            {
                key: 'url',
                type: 'text',
                defaultValue: '',
                placeholder: 'https://raw.githubusercontent.com/…/latest.js',
                label: label('脚本地址', 'Script address', 'Alamat skrip', 'Địa chỉ tập lệnh'),
            },
            {
                key: 'mirror',
                type: 'boolean',
                defaultValue: true,
                label: label('GitHub 镜像加速', 'GitHub mirror', 'Mirror GitHub', 'Gương GitHub'),
                description: label(
                    'GitHub 上的地址改从 gh-proxy.org 下载（raw 常常直连不上）。别的地址不受影响。',
                    'GitHub addresses download through gh-proxy.org instead (raw is often unreachable directly). Other addresses are untouched.',
                    'Alamat GitHub diunduh lewat gh-proxy.org (raw sering tidak terjangkau langsung). Alamat lain tidak diubah.',
                    'Địa chỉ GitHub sẽ tải qua gh-proxy.org (raw thường không truy cập trực tiếp được). Địa chỉ khác giữ nguyên.',
                ),
            },
        ],
        async run({ values }) {
            try {
                // 表单值来自宿主的反序列化，类型上不可信：不是字符串就当没填。
                const address = typeof values.url === 'string' ? values.url : '';
                const state = await env.transport.request<LxState | null>(
                    'importScriptFromUrl',
                    address,
                    values.mirror === true,
                );
                if (!state) return { message: env.translate('import.cancelled') };
                apply(state);
                const added = state.scripts.find(script => script.id === state.activeId);
                return { message: env.translate('import.done', { name: added?.name ?? '' }) };
            } catch (error) {
                if (error instanceof LxImportFailed) return { message: env.translate(`import.failed.${error.reason}`) || env.translate('import.failed.load-failed') };
                throw error;
            }
        },
    });

    const registerDynamic = (state: LxState) => {
        for (const handle of dynamic) handle.unregister();
        dynamic = [];
        if (state.scripts.length === 0) return;
        const scripts = state.scripts.map(script => ({ value: script.id, label: scriptLabel(script) }));
        if (state.scripts.length > 1) {
            dynamic.push(env.register({
                id: 'select-script',
                label: label('洛雪音源：切换自定义源脚本', 'LX Music Source: Switch the custom source script', 'LX Music Source: Ganti skrip sumber kustom', 'LX Music Source: Đổi tập lệnh nguồn tùy chỉnh'),
                keywords: ['lx', 'lxmusic', '洛雪', 'script', '脚本'],
                params: [{
                    key: 'script', type: 'select', options: scripts, defaultValue: state.activeId ?? scripts[0].value,
                    label: label('脚本', 'Script', 'Skrip', 'Tập lệnh'),
                }],
                async run({ values }) {
                    const next = apply(await env.transport.request<LxState>('selectScript', String(values.script)));
                    return { message: env.translate('select.done', { name: next.scripts.find(script => script.id === next.activeId)?.name ?? '' }) };
                },
            }));
        }
        dynamic.push(env.register({
            id: 'remove-script',
            label: label('洛雪音源：移除自定义源脚本', 'LX Music Source: Remove a custom source script', 'LX Music Source: Hapus skrip sumber kustom', 'LX Music Source: Xóa tập lệnh nguồn tùy chỉnh'),
            keywords: ['lx', 'lxmusic', '洛雪', 'script', '脚本'],
            params: [{
                key: 'script', type: 'select', options: scripts, defaultValue: state.activeId ?? scripts[0].value,
                label: label('脚本', 'Script', 'Skrip', 'Tập lệnh'),
            }],
            async run({ values }) {
                const removed = state.scripts.find(script => script.id === String(values.script));
                apply(await env.transport.request<LxState>('removeScript', String(values.script)));
                return { message: env.translate('remove.done', { name: removed?.name ?? '' }) };
            },
        }));
        if (state.platforms.length > 1) {
            dynamic.push(env.register({
                id: 'search-platform',
                label: label('洛雪音源：切换搜索平台', 'LX Music Source: Switch the platform searched', 'LX Music Source: Ganti platform pencarian', 'LX Music Source: Đổi nền tảng tìm kiếm'),
                description: label(
                    '搜索用哪一家的曲库，或四家一起搜（默认）。只列当前脚本支持的平台；榜单仍按一家。',
                    'Which platform’s catalog the search uses, or all four at once (the default). Only the platforms the current script serves are listed; charts still use one.',
                    'Katalog platform mana yang dipakai pencarian, atau keempatnya sekaligus (bawaan). Hanya platform yang didukung skrip saat ini yang ditampilkan; tangga lagu tetap satu platform.',
                    'Tìm kiếm dùng danh mục của nền tảng nào, hoặc cả bốn cùng lúc (mặc định). Chỉ liệt kê các nền tảng mà tập lệnh hiện tại hỗ trợ; bảng xếp hạng vẫn dùng một nền tảng.',
                ),
                keywords: ['lx', 'lxmusic', '洛雪', 'platform', '平台', '搜索范围', '全部', '聚合'],
                params: [{
                    key: 'platform', type: 'select', defaultValue: state.searchAll ? ALL_PLATFORMS : state.platform ?? state.platforms[0],
                    options: [
                        { value: ALL_PLATFORMS, label: ALL_PLATFORMS_LABEL },
                        ...state.platforms.map(key => ({ value: key, label: PLATFORM_LABELS[key] ?? plain(key) })),
                    ],
                    label: label('搜索范围', 'Search scope', 'Cakupan pencarian', 'Phạm vi tìm kiếm'),
                }],
                async run({ values }) {
                    const picked = String(values.platform);
                    const next = apply(await env.transport.request<LxState>('setPlatform', picked));
                    return {
                        message: picked === ALL_PLATFORMS
                            ? env.translate('platformSwitch.all')
                            : env.translate('platformSwitch.done', { platform: env.translate(`platform.${next.platform ?? 'other'}`) }),
                    };
                },
            }));
        }
    };

    return registerDynamic;
};
