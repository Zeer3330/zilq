import { describe, expect, it } from 'vitest';
import {
    DIAGNOSTIC_TTL_MS, MAX_DIAGNOSTICS, PROBE_CACHE_VERSION, SLOW_SCRIPT_TTL_MS, SLOW_STREAK_THRESHOLD,
    deserializeProbeCache, diagnosticKey, emptyProbeCache, hashScriptCode, serializeProbeCache,
} from '../../../sources/lxmusic/main/probeCache';
import type { FlatDiagnostic, FlatSlowScript } from '../../../sources/lxmusic/main/probeCache';

// 探测缓存落盘格式：脚本固有诊断能力 + 慢脚本名单。磁盘数据一律当不可信输入。

const cell = (ok: boolean, note = '') => ({ ok, note });
const diagnostic = (scriptId: string, platform: string, at: number, hash = 'h1'): FlatDiagnostic => ({
    scriptId, platform, hash, search: cell(true), lyric: cell(false, 'not declared'), at,
});
const slow = (scriptId: string, streak: number, at: number): FlatSlowScript => ({ scriptId, streak, at });

describe('probe cache serialization', () => {
    it('round-trips diagnostics and slow scripts', () => {
        const now = 1_000_000;
        const diags = new Map<string, FlatDiagnostic>([
            [diagnosticKey('s1', 'tx'), diagnostic('s1', 'tx', now)],
        ]);
        const slowScripts = new Map<string, FlatSlowScript>([['s1', slow('s1', 3, now)]]);
        const raw = serializeProbeCache(diags, slowScripts, now);
        expect(raw.version).toBe(PROBE_CACHE_VERSION);
        const out = deserializeProbeCache(raw, { now, isScriptKnown: () => true });
        expect(out.diagnostics.get('s1|tx')).toMatchObject({ hash: 'h1', search: { ok: true } });
        expect(out.slowScripts.get('s1')?.streak).toBe(3);
    });

    it('drops expired entries and unknown scripts', () => {
        const now = 1_000_000;
        const diags = new Map<string, FlatDiagnostic>([
            [diagnosticKey('s1', 'tx'), diagnostic('s1', 'tx', now - DIAGNOSTIC_TTL_MS - 1)],
            [diagnosticKey('gone', 'tx'), diagnostic('gone', 'tx', now)],
        ]);
        const slowScripts = new Map<string, FlatSlowScript>([
            ['s1', slow('s1', 3, now - SLOW_SCRIPT_TTL_MS - 1)],
            ['gone', slow('gone', 5, now)],
        ]);
        const raw = serializeProbeCache(diags, slowScripts, now);
        // serialize 丢掉过期的 s1，但 gone 脚本是新的、留着；脚本是否还存在留给 deserialize 判。
        expect(raw.diagnostics.map(d => d.scriptId)).toEqual(['gone']);
        expect(raw.slowScripts.map(s => s.scriptId)).toEqual(['gone']);
        const out = deserializeProbeCache(raw, { now, isScriptKnown: id => id === 's1' });
        expect(out.diagnostics.size).toBe(0);
        expect(out.slowScripts.size).toBe(0);
    });

    it('keeps only slow scripts at or above the threshold', () => {
        const now = 1_000_000;
        const slowScripts = new Map<string, FlatSlowScript>([
            ['s1', slow('s1', 1, now)],
            ['s2', slow('s2', SLOW_STREAK_THRESHOLD, now)],
        ]);
        const raw = serializeProbeCache(new Map(), slowScripts, now);
        expect(raw.slowScripts.map(s => s.scriptId)).toEqual(['s2']);
    });

    it('caps diagnostics to the configured maximum', () => {
        const now = 1_000_000;
        const diags = new Map<string, FlatDiagnostic>();
        for (let i = 0; i < MAX_DIAGNOSTICS + 10; i++) diags.set(`s${i}|tx`, diagnostic(`s${i}`, 'tx', now - i));
        const raw = serializeProbeCache(diags, new Map(), now);
        expect(raw.diagnostics).toHaveLength(MAX_DIAGNOSTICS);
    });

    it('treats malformed or versioned-out data as empty', () => {
        expect(deserializeProbeCache(null, { now: 1, isScriptKnown: () => true }).diagnostics.size).toBe(0);
        expect(deserializeProbeCache({ version: PROBE_CACHE_VERSION + 1, diagnostics: [] }, { now: 1, isScriptKnown: () => true }).diagnostics.size).toBe(0);
        const bad = {
            version: PROBE_CACHE_VERSION,
            diagnostics: [{ scriptId: 's1', platform: 'tx', hash: 'h', search: { ok: 'yes' }, lyric: cell(false), at: 1 }],
            slowScripts: [{ scriptId: 's2', streak: 'many', at: 1 }],
        };
        const out = deserializeProbeCache(bad, { now: 1, isScriptKnown: () => true });
        expect(out.diagnostics.size).toBe(0);
        expect(out.slowScripts.size).toBe(0);
    });

    it('empty cache is independent maps', () => {
        const a = emptyProbeCache();
        const b = emptyProbeCache();
        a.diagnostics.set('x', diagnostic('x', 'tx', 1));
        expect(b.diagnostics.size).toBe(0);
    });
});

describe('script content hash', () => {
    it('is stable for the same code and changes when code changes', () => {
        const code = 'module.exports = { source: async () => [] };';
        expect(hashScriptCode(code)).toBe(hashScriptCode(code));
        expect(hashScriptCode(code)).not.toBe(hashScriptCode(`${code}\n// changed`));
    });

    it('returns a non-empty short string', () => {
        const hash = hashScriptCode('');
        expect(hash.length).toBeGreaterThan(0);
        expect(hash.length).toBeLessThanOrEqual(8);
    });
});
