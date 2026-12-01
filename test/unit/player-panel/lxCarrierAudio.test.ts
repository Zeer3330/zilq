// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { deriveLxCarrierAudio, LX_QUALITY_LEVELS, lxQualityToHost } from '@/components/panelTab/useLxCarrierAudio';

// test/unit/player-panel/lxCarrierAudio.test.ts
// 音质页显示洛雪载体：档位列表是音源的固定能力（四档），不随某一首歌的实测结果变，
// 所以切档、换歌都不会让下拉缩水；这里测的是「这首实际出声的档位」怎么挑、怎么换算。

const record = (overrides: Record<string, unknown> = {}) => ({
    scriptId: 's1',
    scriptName: '星澜聚合音源',
    platform: 'kg',
    quality: 'standard',
    nativeId: 'aaa',
    ...overrides,
});

const state = (lastAudio: Record<string, unknown> | null = {}, recentAudio?: Array<Record<string, unknown>>) => ({
    lastAudio: lastAudio === null ? null : record(lastAudio),
    ...(recentAudio ? { recentAudio: recentAudio.map(entry => record(entry)) } : {}),
    scripts: [{ id: 's1', name: '星澜聚合音源', sources: { kg: { actions: ['musicUrl'], qualities: ['128k'] } } }],
});

describe('洛雪音质页的档位列表', () => {
    it('固定四档（音源能力），不含宿主自己的 ultra', () => {
        expect([...LX_QUALITY_LEVELS]).toEqual(['standard', 'high', 'lossless', 'hires']);
    });
});

describe('洛雪载体当前实际出声的档位', () => {
    it('按载体 id 挑本歌的记录，而不是「最近一次」（预取会把最近一次换成下一首）', () => {
        const info = deriveLxCarrierAudio(state(
            { nativeId: 'prefetched', quality: 'lossless' },
            [{ nativeId: 'mine', quality: 'hires' }, { nativeId: 'prefetched', quality: 'lossless' }],
        ), 'kg:mine');
        expect(info?.quality).toBe('hires');
    });

    it('载体 id 只有原生 id 时也认', () => {
        expect(deriveLxCarrierAudio(state({ nativeId: 'mine', quality: 'high' }), 'mine')?.quality).toBe('high');
    });

    it('最近几首里没有这首（还没取过址）就答「不知道」，不拿别人的档位冒充', () => {
        const info = deriveLxCarrierAudio(state({ nativeId: 'other', quality: 'hires' }), 'kg:mine');
        expect(info).toBeNull();
    });

    it('没有给载体 id 时退回最近一次（设置页那种不关心具体哪首的地方）', () => {
        expect(deriveLxCarrierAudio(state({ nativeId: 'other', quality: 'lossless' }))?.quality).toBe('lossless');
    });

    it('退档后报的是退到的那一档（不是用户选的那一档）', () => {
        expect(deriveLxCarrierAudio(state({ quality: 'high' }), 'kg:aaa')?.quality).toBe('high');
    });

    it('旧数据里的洛雪档换算成宿主档', () => {
        expect(deriveLxCarrierAudio(state({ quality: 'flac24bit' }), 'kg:aaa')?.quality).toBe('hires');
    });

    it('认不出的档答「不知道」（null），让界面退回偏好，不硬猜一档', () => {
        expect(deriveLxCarrierAudio(state({ quality: 'bogus' }), 'kg:aaa')?.quality).toBeNull();
    });

    it('没有 lastAudio（脚本刚被移除）什么也不给', () => {
        expect(deriveLxCarrierAudio(state(null), 'kg:aaa')).toBeNull();
    });

    it('带上脚本名与平台，音质页据此显示「洛雪音源：脚本名」', () => {
        const info = deriveLxCarrierAudio(state({ quality: 'lossless' }), 'kg:aaa');
        expect(info?.scriptName).toBe('星澜聚合音源');
        expect(info?.platform).toBe('kg');
    });
});

describe('洛雪档换算', () => {
    it('四档都能换算，未知档返回 null', () => {
        expect(lxQualityToHost('128k')).toBe('standard');
        expect(lxQualityToHost('320k')).toBe('high');
        expect(lxQualityToHost('flac')).toBe('lossless');
        expect(lxQualityToHost('flac24bit')).toBe('hires');
        expect(lxQualityToHost('ultra')).toBeNull();
    });
});
