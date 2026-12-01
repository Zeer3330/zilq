import type { FoliumSourceFailureDetail } from '@folia/folium';

// sources/lxmusic/client/lxFailure.ts
// 洛雪取不到地址时交出的事实（describeFailure）。不写这个函数，宿主只看到「一个抛出来的错」，
// 一律按 unknown 算——界面上就是「洛雪音源 播放失败 / 未知错误」，明明知道原因也说不出来。
//
// main 入口的错误已经由 lxTransport 换成了宿主认识的那几个码：
//   network          连不上平台（main 的 fetch 失败）
//   unavailable      脚本库侧：没有脚本给出能出声的地址、地址探不通，或者 main 没回答
//   unsupported      没有启用脚本供这家平台 / 这家脚本没有可用的档位
//   not-playable     地址被出口闸拦了（本机/内网目标）
//   invalid-response main 答得不成样子
// 这里只说这些码分别意味着哪一种情况；具体是哪个脚本、探链为什么失败只进日志
// （main 的英文原话不拿去给使用者看，界面引的是情况本身）。

type FoliumSourceFailureCase = NonNullable<FoliumSourceFailureDetail['case']>;

// main 入口的码是字符串（lxTransport 映射后才交给宿主）：按结构读，别 import 宿主的错误类。
const codeOf = (error: unknown): string | null => (
    typeof error === 'object' && error !== null && typeof (error as { code?: unknown }).code === 'string'
        ? (error as { code: string }).code
        : null
);

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : '');

/**
 * 洛雪的一次失败是什么情况；不是宿主给洛雪的错误（没有码）回 null，交给共用的规则。
 */
export const describeLxFailure = (
    _operation: 'audio' | 'collection',
    error: unknown,
): FoliumSourceFailureDetail | null => {
    const code = codeOf(error);
    if (!code) return null;
    const message = messageOf(error);
    const said = (value: FoliumSourceFailureCase): FoliumSourceFailureDetail => ({ case: value });

    switch (code) {
        // 连不上：main 请求平台失败，或者 main 入口自己没回答（后端没起来）。
        case 'network':
            return said('unreachable');
        case 'unavailable':
            // 「LX Music source backend did not answer」是 transport 在 rpc 本身失败时写的：
            // 这一边没问到 main，不是脚本说了「取不到」。别的 unavailable 都是脚本答了、都没给可出声的地址。
            return said(/did not answer/i.test(message) ? 'unreachable' : 'no-audio');
        // 没有启用脚本供这家平台，或这家脚本没有用户要的档位：脚本库/配置的问题，重试同一首歌也一样。
        case 'unsupported':
            return said('not-configured');
        // 地址被出口闸拦了：这家脚本这条路走不通，先按「没给出音频」说，别的载体还有机会。
        case 'not-playable':
            return said('no-audio');
        case 'invalid-response':
            return said('unknown');
        default:
            return null;
    }
};
