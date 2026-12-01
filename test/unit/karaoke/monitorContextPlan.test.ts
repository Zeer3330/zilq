import { describe, expect, it } from 'vitest';

import { monitorContextPlan } from '../../../src/karaoke/monitor/monitorContextPlan';

// test/unit/karaoke/monitorContextPlan.test.ts
// 耳返是否共用播放 context：同设备省一层输出缓冲，异设备独立，default 归一。

describe('monitorContextPlan', () => {
    it('shares the context when both follow the system', () => {
        expect(monitorContextPlan('', '').shared).toBe(true);
        expect(monitorContextPlan('default', '').shared).toBe(true);
        expect(monitorContextPlan('default', 'default').shared).toBe(true);
    });

    it('shares the context on the same explicit device', () => {
        const plan = monitorContextPlan('usb-headset', 'usb-headset');
        expect(plan.shared).toBe(true);
        expect(plan.playbackId).toBe('usb-headset');
    });

    it('keeps separate contexts on different devices', () => {
        expect(monitorContextPlan('speakers', 'usb-headset').shared).toBe(false);
        expect(monitorContextPlan('default', 'usb-headset').shared).toBe(false);
    });
});
