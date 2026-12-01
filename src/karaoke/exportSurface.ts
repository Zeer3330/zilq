// src/karaoke/exportSurface.ts
// 命令面板的 `karaoke-export` 与结算页导出区之间的小桥：舞台在挂载时登记一个「把导出区滚到眼前」的回调，
// 命令只问这份登记，不自己猜 DOM id，也不在没结算时打开一个不存在的面板。

type FocusExport = () => boolean;

let focus: FocusExport | null = null;

/** 结算页登记/注销自己的导出区。后登记者覆盖，注销时只在仍是自己时清掉。 */
export const registerKaraokeExportSurface = (handler: FocusExport | null): (() => void) => {
    if (handler === null) {
        if (focus !== null) focus = null;
        return () => {};
    }
    const previous = focus;
    focus = handler;
    return () => {
        if (focus === handler) focus = previous;
    };
};

/** 有结算结果且导出区在页面上时返回 true。 */
export const hasKaraokeExportSurface = (): boolean => focus !== null;

/** 让命令面板跳到导出区；没有结算页时返回 false，调用方据此选择不执行。 */
export const focusKaraokeExport = (): boolean => focus?.() ?? false;
