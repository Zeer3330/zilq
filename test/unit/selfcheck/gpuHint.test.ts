import { describe, expect, it } from 'vitest';
import { GPU_HINT_OFFERED_KEY, isIntegratedGpu, shouldOfferGpuHint } from '../../../src/components/selfcheck/gpuHint';

// test/unit/selfcheck/gpuHint.test.ts
// 宁可漏报也不要在独显机器上弹「你在用核显」：误报会把人赶去改一个本来正确的设置。

describe('integrated adapter detection', () => {
    it('recognises how DXGI names integrated adapters', () => {
        const names = [
            'Intel(R) UHD Graphics 770',
            'Intel(R) Iris(R) Xe Graphics',
            'Intel HD Graphics 630',
            'AMD Radeon Graphics',
            'AMD Radeon(TM) Graphics',
            'AMD Radeon Vega 8 Graphics',
        ];
        for (const name of names) expect(isIntegratedGpu(name)).toBe(true);
    });

    it('leaves discrete cards, Apple Silicon and missing names alone', () => {
        const names = [
            'NVIDIA GeForce RTX 5060 Ti',
            'AMD Radeon RX 7800 XT',
            'Apple M4 Pro',
            'Microsoft Basic Render Driver',
            '', null, undefined,
        ];
        for (const name of names) expect(isIntegratedGpu(name)).toBe(false);
    });

    it('keeps the "offered once" key stable', () => {
        expect(GPU_HINT_OFFERED_KEY).toBe('folia_gpu_hint_offered');
    });
});

describe('when to offer the hint', () => {
    const integrated = { activeGpu: 'Intel(R) UHD Graphics 770', adapters: 4, applied: 'high-performance' as const, source: 'setting' as const };

    it('offers only when there is a discrete card to switch to', () => {
        expect(shouldOfferGpuHint(integrated)).toBe(true);
        expect(shouldOfferGpuHint({ ...integrated, activeGpu: 'NVIDIA GeForce RTX 5060 Ti' })).toBe(false);
        expect(shouldOfferGpuHint({ ...integrated, adapters: 1 })).toBe(false);
        expect(shouldOfferGpuHint({ ...integrated, activeGpu: null })).toBe(false);
        expect(shouldOfferGpuHint(null)).toBe(false);
    });

    it('does not argue with a listener who chose power saving on purpose', () => {
        expect(shouldOfferGpuHint({ ...integrated, applied: 'low-power', source: 'setting' })).toBe(false);
        expect(shouldOfferGpuHint({ ...integrated, applied: 'low-power', source: 'command-line' })).toBe(true);
    });
});
