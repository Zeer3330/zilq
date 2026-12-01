// src/karaoke/monitor/calibrationBridge.ts
// 命令面板调校准用的桥：校准函数活在舞台的 hook 里（要 recorderRef），命令面板拿不到组件内部。
// hook 挂载时登记，卸载时清空；命令面板经这里读同一份可用性判断、触发同一个校准。

export type CalibrationAction = {
    calibrate: () => Promise<unknown>;
    canCalibrate: boolean;
};

let action: CalibrationAction | null = null;

export const registerCalibrationAction = (next: CalibrationAction | null): void => { action = next; };
export const calibrationAvailable = (): boolean => action?.canCalibrate === true;
export const runCalibration = (): void => { void action?.calibrate(); };
