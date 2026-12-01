import { describe, expect, it } from 'vitest';
import {
    FAILURE_CACHE_VERSION, FAILURE_TTL_MS, MAX_FAILURES,
    deserializeFailureCache, emptyFailureCache, failureKey, serializeFailureCache,
} from '../../../sources/lxmusic/main/failureCache';
import { hashScriptCode } from '../../../sources/lxmusic/main/probeCache';
import type { FlatFailure } from '../../../sources/lxmusic/main/failureCache';

// 取流失败记忆：把「脚本 × 这首歌」的短期失败落盘，过期 / 脚本改了 / 脚本删了都作废。

const now = 1_000_000;
const failure = (scriptId: string, at: number, hash = 'h1'): FlatFailure => ({
    songKey: 'tx:003cSpLc3tIjnt', scriptId, hash, note: 'the script did not answer in time', at,
});

describe('failure cache serialization', () => {
    it('round-trips failures', () => {
        const failures = new Map<string, FlatFailure>([[failureKey('tx:003cSpLc3tIjnt', 's1'), failure('s1', now)]]);
        const raw = serializeFailureCache(failures, now);
        expect(raw.version).toBe(FAILURE_CACHE_VERSION);
        const out = deserializeFailureCache(raw, {
            now,
            isScriptKnown: () => true,
            codeOf: () => 'source code version 1',
        });
        // 哈希对不上（h1 vs 真实代码哈希），按设计应作废——这里传一个能算出 h1 的假代码不现实，
        // 所以验证「哈希不符即丢弃」这条行为；正常往返在下面用真实哈希测。
        expect(out.failures.size).toBe(0);
    });

    it('round-trips with the real script hash', () => {
        const code = 'const a = 1;';
        const hash = hashScriptCode(code);
        const entry = failure('s1', now, hash);
        const failures = new Map<string, FlatFailure>([[failureKey(entry.songKey, 's1'), entry]]);
        const raw = serializeFailureCache(failures, now);
        const out = deserializeFailureCache(raw, { now, isScriptKnown: () => true, codeOf: () => code });
        expect(out.failures.get('tx:003cSpLc3tIjnt|s1')).toMatchObject({ hash, note: entry.note });
    });

    it('drops a failure when the script changed (author fixed it)', () => {
        const code = 'const a = 1;';
        const hash = hashScriptCode(code);
        const entry = failure('s1', now, hash);
        const raw = serializeFailureCache(new Map([[failureKey(entry.songKey, 's1'), entry]]), now);
        const out = deserializeFailureCache(raw, { now, isScriptKnown: () => true, codeOf: () => 'const a = 2;' });
        expect(out.failures.size).toBe(0);
    });

    it('drops expired failures and unknown scripts', () => {
        const expired = failure('s1', now - FAILURE_TTL_MS - 1);
        const gone = failure('gone', now);
        const raw = serializeFailureCache(new Map([
            [failureKey(expired.songKey, 's1'), expired],
            [failureKey(gone.songKey, 'gone'), gone],
        ]), now);
        expect(raw.failures.map(f => f.scriptId)).toEqual(['gone']);
        const codeOf = (id: string) => id === 's1' ? 'x' : null;
        const out = deserializeFailureCache(raw, { now, isScriptKnown: id => id === 's1', codeOf });
        expect(out.failures.size).toBe(0);
    });

    it('caps the number of stored failures', () => {
        const failures = new Map<string, FlatFailure>();
        for (let i = 0; i < MAX_FAILURES + 10; i++) {
            failures.set(failureKey('song', `s${i}`), { ...failure('s1', now), scriptId: `s${i}` });
        }
        const raw = serializeFailureCache(failures, now);
        expect(raw.failures.length).toBe(MAX_FAILURES);
    });

    it('rejects wrong version and malformed input', () => {
        expect(deserializeFailureCache({ version: 99, failures: [] }, { now, isScriptKnown: () => true, codeOf: () => 'x' }).failures.size).toBe(0);
        expect(deserializeFailureCache(null, { now, isScriptKnown: () => true, codeOf: () => 'x' }).failures.size).toBe(0);
        expect(emptyFailureCache().failures.size).toBe(0);
    });
});
