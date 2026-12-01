// src/videoBackground/vendor/qrcode.d.mts
// vendor/qrcode.mjs（qrcode-generator 1.4.4，MIT）的类型声明：只写登录面板用到的几个成员。

declare const qrcode: ((
    typeNumber: number,
    errorCorrectionLevel: 'L' | 'M' | 'Q' | 'H',
) => {
    addData: (data: string) => void;
    make: () => void;
    getModuleCount: () => number;
    isDark: (row: number, col: number) => boolean;
}) & {
    stringToBytes: (text: string) => number[];
    stringToBytesFuncs: Record<string, (text: string) => number[]>;
};

export default qrcode;
