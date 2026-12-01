// src/karaoke/monitor/monitorContextPlan.ts
// 耳返 context 合并的纯判定：播放出口与耳返出口解析后是同一设备时，节点建在播放 context 上，
// 不另开 AudioContext（省一层输出缓冲）；不同设备才走独立 context + setSinkId。只做判定，不碰节点。

import { normalizeDeviceId } from './monitorDevices';

export type MonitorContextPlan = {
    /** true：把耳返节点建在播放 context 上，不 setSinkId、teardown 不 close。 */
    shared: boolean;
    /** 归一化后的设备 id，给调用方做日志与比较。 */
    playbackId: string;
    monitorId: string;
};

/**
 * 判定是否共用播放 context。'' 与 'default' 都归一成 ''（跟随系统），两边都跟随系统即同一设备。
 * 调用方传进来的 devices 若含 label，可由它处理「名字相同但 id 不同」的情况；这里只按 id 归一。
 */
export const monitorContextPlan = (
    playbackDeviceId: string,
    monitorDeviceId: string,
): MonitorContextPlan => {
    const playbackId = normalizeDeviceId(playbackDeviceId);
    const monitorId = normalizeDeviceId(monitorDeviceId);
    return { shared: playbackId === monitorId, playbackId, monitorId };
};
