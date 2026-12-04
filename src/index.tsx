import { Buffer } from 'buffer';
import { installGlobalVisualizerFrameRateLimiter } from './utils/frameRateLimiter';
import { installConsoleLogCapture } from './utils/consoleLogBuffer';
import { installDebugModule } from './services/debug/debugModule';
import { installMemorySampleFeed } from './services/debug/memorySamples';
import { isPerfCheckSurface } from './utils/appSurface';
import { installMobileHostBridge } from './mobile/hostBridge';
import { installMobileShell, isMobileShell } from './mobile/shell';
import './mobile/shell.css';
import { installNativeLoginBridge } from './mobile/nativeLogin';
import { installPhoneLoginBridge } from './mobile/phoneLogin';
// import { installCoverSizeAudit } from './services/debug/coverSizeSamples';
// @ts-ignore
globalThis.Buffer = Buffer;
// First, so the debug overlay's console tab has the startup lines too - they are where a failure
// to reach a library or restore a session shows up.
installConsoleLogCapture();
// Right after it, so the startup lines reach the runtime log file too and not only the in-memory
// buffer. Both no-op off Electron. See services/debug/debugModule.ts.
// Not in the performance check's window: the log pipe is the first-party windows' (the main process
// refuses it there), and the check writes its result through its own channel (electron/perfCheck.cjs).
if (!isPerfCheckSurface) {
    installDebugModule();
    installMemorySampleFeed();
}
// Cover size audit, left wired but switched off: it answered whether the provider CDNs honour the
// size in a cover URL - they do - and that is not a question worth re-asking every session. The
// collector and its panel are still in the tree, and `?probe=coverSizeAudit` still reaches them.
// To bring the tab back, uncomment this line and the four sites in DevDebugOverlay.tsx. It was dev
// only even then: a packaged build has nothing to do with the answer, so it should not pay the
// observer or the rows it retains.
// if (import.meta.env.DEV) installCoverSizeAudit();
installGlobalVisualizerFrameRateLimiter();

// 手机壳：先给 <html> 打上 data-shell，布局差异（shell.css）按它生效；宿主（node 服务）在的话
// 再装 window.electron 垫片，不在就继续走 Web 降级路径。桌面构建的 mode 不是 mobile，整块跳过。
if (isMobileShell()) {
    installMobileShell();
    void installMobileHostBridge();
    installNativeLoginBridge();
    installPhoneLoginBridge();
}

void import('./bootstrap');
// window.__foliaDev and the ?skipStartup / ?mockSong launch flags (src/dev/devLaunchFlags.ts).
if (import.meta.env.DEV) void import('./dev/devTools');
