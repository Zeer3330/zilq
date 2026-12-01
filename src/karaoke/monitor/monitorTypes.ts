// src/karaoke/monitor/monitorTypes.ts
// 耳返旁路的契约：设备选项、延迟来源、输入处理策略。只在这个功能目录里用。

export type MonitorDeviceOption = {
    /** '' 表示跟随系统默认；'default' 也归一到 ''。 */
    value: string;
    label: string;
    /** 同一硬件的设备共用一个 group：'跟随系统' 那条没有名字时靠它找兄弟设备。 */
    groupId: string;
};

export type DelayMode = 'auto' | 'manual';

/** aec = 消掉从扬声器漏进麦克风的伴奏；raw = 保留原始人声（耳机场景）；auto = 按输出设备判定。 */
export type InputProcessing = 'auto' | 'aec' | 'raw';

export type MonitorLatency = {
    baseMs: number;
    outputMs: number;
    captureMs: number;
    totalMs: number;
};

export type MonitorDevices = {
    inputs: MonitorDeviceOption[];
    outputs: MonitorDeviceOption[];
    /** 输出设备 id → 它的名字看起来是不是耳机。 */
    headphoneIds: Set<string>;
};
