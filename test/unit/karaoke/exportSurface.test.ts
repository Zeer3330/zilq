import { describe, expect, it, vi } from 'vitest';

import {
    focusKaraokeExport,
    hasKaraokeExportSurface,
    registerKaraokeExportSurface,
} from '../../../src/karaoke/exportSurface';

describe('karaoke export surface bridge', () => {
    it('is unavailable until the result panel registers itself', () => {
        const unregister = registerKaraokeExportSurface(null);
        expect(hasKaraokeExportSurface()).toBe(false);
        expect(focusKaraokeExport()).toBe(false);
        unregister();
    });

    it('focuses the registered panel and honours its refused focus', () => {
        const handler = vi.fn(() => false);
        const unregister = registerKaraokeExportSurface(handler);
        expect(hasKaraokeExportSurface()).toBe(true);
        expect(focusKaraokeExport()).toBe(false);
        expect(handler).toHaveBeenCalledTimes(1);

        const ok = vi.fn(() => true);
        const unregisterOk = registerKaraokeExportSurface(ok);
        expect(focusKaraokeExport()).toBe(true);
        unregisterOk();
        expect(hasKaraokeExportSurface()).toBe(true);
        expect(focusKaraokeExport()).toBe(false);
        unregister();
        expect(hasKaraokeExportSurface()).toBe(false);
    });
});
