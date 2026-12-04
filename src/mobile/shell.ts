// src/mobile/shell.ts
// 手机壳的样式开关：只在 `--mode mobile` 构建里给 <html> 打上 data-shell="mobile"。
// 布局上的差异都写在 shell.css 里、以 `[data-shell='mobile']` 为前缀，桌面一份都不会命中。

/** 这个构建是不是给手机壳用的（和 hostBridge 装不装无关：没有宿主也要有手机布局）。 */
export const isMobileShell = (): boolean => import.meta.env.MODE === 'mobile';

/** 打标记。样式与安全区在 shell.css 里，这里只负责让选择器生效。 */
export const installMobileShell = (): void => {
    if (typeof document === 'undefined') return;
    document.documentElement.dataset.shell = 'mobile';
};
