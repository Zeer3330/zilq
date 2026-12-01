import { useCallback, useEffect, useRef, useState } from 'react';
import { refreshModelAvailability } from '../../services/analysis/modelAvailability';
import type { RepairProgress, RuntimeHealthSnapshot } from './runtimeHealthTypes';

// src/components/selfcheck/useRuntimeHealth.ts
// Owns the one scan and its repair. A finished repair re-asks the main process, then refreshes the
// model availability store the automix settings read - otherwise the button would finish and the
// engine badge on another page would still say the weights are gone.

export const useRuntimeHealth = () => {
    const [snapshot, setSnapshot] = useState<RuntimeHealthSnapshot | null>(null);
    const [scanning, setScanning] = useState(false);
    const [repairing, setRepairing] = useState<string | null>(null);
    const [progress, setProgress] = useState<RepairProgress | null>(null);
    const [error, setError] = useState<string | null>(null);
    const mounted = useRef(true);

    // StrictMode mounts twice in development: the first cleanup must not leave the ref false for
    // the second mount, or every "if (mounted.current)" below silently drops the scan result.
    useEffect(() => {
        mounted.current = true;
        return () => { mounted.current = false; };
    }, []);

    const scan = useCallback(async () => {
        const api = window.electron?.runtimeHealth;
        if (!api) return;
        setScanning(true);
        setError(null);
        try {
            const next = await api.scan();
            if (mounted.current) setSnapshot(next);
        } catch (caught) {
            console.warn('[SelfCheck] scan failed', caught);
            if (mounted.current) setError('runtimeHealth.scanFailed');
        } finally {
            if (mounted.current) setScanning(false);
        }
    }, []);

    useEffect(() => {
        void scan();
        return window.electron?.runtimeHealth?.onProgress((next) => {
            if (mounted.current) setProgress(next);
        });
    }, [scan]);

    const repair = useCallback(async (id: string) => {
        const api = window.electron?.runtimeHealth;
        if (!api) return;
        setRepairing(id);
        setProgress(null);
        setError(null);
        try {
            const result = await api.repair(id);
            if (!result.ok) {
                console.warn('[SelfCheck] repair failed', result.error);
                setError('runtimeHealth.repairFailed');
            }
            await scan();
            // The engine badge and the 表现模式 switch read this store, not the snapshot here.
            void refreshModelAvailability();
        } finally {
            if (mounted.current) {
                setRepairing(null);
                setProgress(null);
            }
        }
    }, [scan]);

    return { snapshot, scanning, repairing, progress, error, scan, repair };
};
