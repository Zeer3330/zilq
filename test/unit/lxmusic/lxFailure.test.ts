import { describe, expect, it } from 'vitest';
import { describeLxFailure } from '../../../sources/lxmusic/client/lxFailure';

// test/unit/lxmusic/lxFailure.test.ts
// 洛雪取不到地址时说的那句话：宿主只认 describeFailure 交出来的事实，不写它一律按 unknown
// （界面上是「播放失败 / 未知错误」）。这里钉住每个码分别意味着哪一种情况。

// 宿主的错误按结构读（code 是字符串）：对象就够。
const hostError = (code: string, message = '') => Object.assign(new Error(message), { code });

describe('洛雪的失败分类', () => {
    it('连不上平台 / main 没回答：说连不上，不说这首歌放不了', () => {
        expect(describeLxFailure('audio', hostError('network'))).toEqual({ case: 'unreachable' });
        expect(describeLxFailure('audio', hostError('unavailable', 'LX Music source backend did not answer')))
            .toEqual({ case: 'unreachable' });
    });

    it('脚本都没给出能出声的地址：说这家音源没返回音频', () => {
        expect(describeLxFailure('audio', hostError('unavailable', 'kg: every script failed for this song recently')))
            .toEqual({ case: 'no-audio' });
        expect(describeLxFailure('audio', hostError('not-playable', 'the address was blocked')))
            .toEqual({ case: 'no-audio' });
    });

    it('没有脚本供这家平台 / 没有可用档位：是脚本库没配好，不是这首歌的错', () => {
        expect(describeLxFailure('audio', hostError('unsupported', 'no enabled script serves kg')))
            .toEqual({ case: 'not-configured' });
        expect(describeLxFailure('audio', hostError('unsupported', 'x serves no usable quality')))
            .toEqual({ case: 'not-configured' });
    });

    it('答得不成样子：原因不明，但仍旧是一种情况（不落到 unknown 的默认文案上也无所谓）', () => {
        expect(describeLxFailure('audio', hostError('invalid-response'))).toEqual({ case: 'unknown' });
    });

    it('不是洛雪的错误：什么都不说，交给共用的规则', () => {
        expect(describeLxFailure('audio', new Error('boom'))).toBeNull();
        expect(describeLxFailure('collection', null)).toBeNull();
        expect(describeLxFailure('audio', { code: 42 })).toBeNull();
    });
});
