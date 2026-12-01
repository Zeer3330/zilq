import type { DelayMode, InputProcessing, MonitorDevices, MonitorDeviceOption, MonitorLatency } from './monitorTypes';

// src/karaoke/monitor/monitorDevices.ts
// 设备表与延迟的纯换算：枚举结果归一、耳机判定、AEC 策略解析。不碰 React 和音频节点。

const HEADPHONE_HINT = /(headphone|headset|earphone|earbud|airpod|耳机|耳麦|耳塞)/i;
const SPEAKER_HINT = /(speaker|扬声器|音响|音箱)/i;
/** 无线输出：蓝牙耳机的往返延迟通常 100 ms 以上，边唱边听不能用。 */
const WIRELESS_HINT = /(bluetooth|蓝牙|wireless|无线|airpod|buds|wh-1000)/i;

/** 浏览器不给设备类型，只能按名字猜；猜不出来就当外放（保守，宁可消伴奏也不吞人声时误判）。 */
export const looksLikeHeadphone = (label: string): boolean => {
    const text = label;
    if (HEADPHONE_HINT.test(text)) return true;
    // 「蓝牙」本身不能当耳机证据：蓝牙音箱同样会带这个词。
    if (SPEAKER_HINT.test(text)) return false;
    return /(air|buds|wh-|qm|studio|bud)/i.test(text);
};

/** 名字像不像无线输出。浏览器不给连接类型，只能按名字猜；猜错只是多一条提示。 */
export const looksWireless = (label: string): boolean => WIRELESS_HINT.test(label);

/**
 * Windows 把 USB 耳机的输出端也写成「扬声器 (设备名) (USB ID)」，光看名字会误判成外放。
 * 同一硬件的麦克风和输出端名字（或 USB ID）一致，这种配对才是耳麦的可靠标志。
 */
export const deviceIdentity = (label: string): string => {
    // 只认 USB ID。板载麦克风和扬声器常共用「Realtek High Definition Audio」这个名字，
    // 没有硬件 ID 的同名设备不能当成耳麦，否则外放时 AEC 会被错误关掉。
    const usbId = label.match(/\(([0-9a-f]{4}:[0-9a-f]{4})\)/i);
    return usbId ? usbId[1].toLowerCase() : '';
};

/** '' 与 'default' 都表示跟随系统默认，归一成 ''，免得下拉里出现两项。 */
export const normalizeDeviceId = (deviceId: string): string => (
    !deviceId || deviceId === 'default' ? '' : deviceId
);

/** 去掉 "Default - " 这类前缀之后还剩不剩设备名；只写 "Default" 的那条不算。 */
const hasDeviceName = (label: string): boolean => (
    label.replace(/^(default|默认|預設|预设)\s*[-–—:]?\s*/i, '').trim().length > 0
);

export const collectMonitorDevices = (devices: MediaDeviceInfo[]): MonitorDevices => {
    const inputs: MonitorDeviceOption[] = [{ value: '', label: '', groupId: '' }];
    const outputs: MonitorDeviceOption[] = [{ value: '', label: '', groupId: '' }];
    // 「跟随系统」在 Windows/macOS 上是 label 带真实设备名的那条 default（"Default - 耳机 (… 蓝牙)"），
    // 个别平台只写 "Default"：拿同 group 的具体设备名补上，否则既判不出耳机也判不出蓝牙。
    const defaultEntry = devices.find(device => device.kind === 'audiooutput' && device.deviceId === 'default');
    const labelOfDevice = (device: MediaDeviceInfo): string => {
        const label = device.label.trim();
        if (device !== defaultEntry || hasDeviceName(label)) return label;
        const sibling = devices.find(other => (
            other !== device && other.kind === 'audiooutput' && other.groupId === device.groupId && hasDeviceName(other.label)
        ));
        return sibling ? sibling.label.trim() : label;
    };
    const inputIdentities = new Set<string>();
    devices.forEach((device) => {
        const label = labelOfDevice(device);
        if (!label) return;
        if (device.kind === 'audioinput') {
            inputs.push({ value: device.deviceId, label, groupId: device.groupId });
            const usbId = deviceIdentity(label);
            if (usbId) inputIdentities.add(usbId);
        }
        if (device.kind === 'audiooutput') outputs.push({ value: device.deviceId, label, groupId: device.groupId });
    });
    const headphoneIds = new Set<string>();
    devices.forEach((device) => {
        if (device.kind !== 'audiooutput') return;
        const label = labelOfDevice(device);
        if (!label) return;
        const usbId = deviceIdentity(label);
        if (looksLikeHeadphone(label) || (usbId && inputIdentities.has(usbId))) {
            headphoneIds.add(device.deviceId);
        }
    });
    return { inputs, outputs, headphoneIds };
};

/** 输入处理策略：耳机时关 AEC 保住人声，外放时开 AEC 挡住伴奏。 */
export const resolveEchoCancellation = (processing: InputProcessing, outputIsHeadphone: boolean): boolean => {
    if (processing === 'raw') return false;
    if (processing === 'aec') return true;
    return !outputIsHeadphone;
};

/**
 * 实测往返链路的近似值：渲染缓冲 + 输出缓冲 + 采集缓冲。单位毫秒。
 * `outputLatency` 在 Windows/WASAPI 上经常报 0（本机实测就是 0），直接用会把往返低报几十毫秒、
 * 让耳朵听到的和面板写的对不上：输出这一侧至少还有一个渲染量子，用 `baseLatency` 当下界。
 */
export const measureMonitorLatency = (
    context: AudioContext | null,
    track: MediaStreamTrack | null,
): MonitorLatency => {
    const baseMs = Math.round((context?.baseLatency ?? 0) * 1000);
    const reportedOutputMs = Math.round((context?.outputLatency ?? 0) * 1000);
    // latency 是 Chrome 117+ 的扩展字段，TS 的 DOM 声明里还没有。
    const settings = track?.getSettings() as { latency?: number } | undefined;
    const captureMs = Math.round((settings?.latency ?? 0) * 1000);
    const outputMs = Math.max(reportedOutputMs, baseMs);
    return { baseMs, outputMs, captureMs, totalMs: baseMs + outputMs + captureMs };
};

/** 延迟补偿的钳制范围；放宽到 ±600 ms（对标全民 K 歌手动面板）。 */
export const DELAY_CLAMP_MS = 600;
export const clampDelayMs = (ms: number): number => Math.max(-DELAY_CLAMP_MS, Math.min(DELAY_CLAMP_MS, ms));

/**
 * 成品该补的延迟 = 输出 + 采集（见 docs/karaoke-plan.md §16.1）：歌手跟着「听到的伴奏」唱，
 * 伴奏到耳朵晚一个输出延迟，人声进麦克风再晚一个采集延迟，两段的和才是人声相对歌曲的滞后。
 * `measuredMs` 是驱动的估计（capture + max(outputLatency, baseLatency)），`calibratedMs` 是环回
 * 校准值——有校准优先用校准，没有才退回估计。手动档在基准上叠加人为偏移。
 */
export const effectiveDelayMs = (
    mode: DelayMode,
    manualOffsetMs: number,
    measuredMs: number,
    calibratedMs: number | null = null,
): number => {
    const base = calibratedMs ?? measuredMs;
    const value = mode === 'manual' ? base + manualOffsetMs : base;
    return clampDelayMs(value);
};

/**
 * 超过 30 ms 就该提示换有线。Jamulus 的实践是人声/鼓最多容忍约 30 ms，
 * 再高就明显唱不准；以前这里是 80 ms，等于把「已经很难唱」的区间当成正常。
 */
export const isHighMonitorLatency = (ms: number): boolean => ms > 30;
