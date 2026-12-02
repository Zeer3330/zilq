# 渲染层 ↔ 宿主 的接口面（手机端重做清单）

> 由 `dev/mobile-probe/node/probe-ipc-surface.mjs` 生成，别手改：跑 `npm run probe:surface` 重新生成。
> 数据源：`electron/preload.cjs`（暴露给渲染层的全部接口）+ `src/` 里的实际引用次数。
> 用途：决定手机端要重做多少东西——`rpc` 的搬一份到本机 Node，`native` 的写 Android 侧，`drop` 的直接不提供。

## 概览

| 处置 | 顶层接口 | 占全部 | 说明 |
| --- | --- | --- | --- |
| `rpc` | 69（其中 52 个在 `src/` 有引用） | 35% | 本机 Node 照搬 |
| `native` | 37（其中 35 个在 `src/` 有引用） | 19% | Android 原生重做 |
| `drop` | 91（其中 88 个在 `src/` 有引用） | 46% | 不提供 |

- 顶层接口共 **197** 个，其中 **22** 个在 `src/` 里没有任何引用（可视为桌面遗留或只给模组用）。
- 渲染层真正会碰到的：**175** 个。
- 分类是关键字规则 + 一份点名纠正表（脚本里的 `OVERRIDES`）；它给出的是工作量级与优先级，不是逐条最终裁决。
- **`drop` 里还有 88 个在 `src/` 里被引用**——这正是必须先做能力表（`capabilities`）的原因：接口不提供之后，界面要"明确说不支持"，而不是静默失败。

## 要照搬的（rpc）

| 接口 | 通道数 | src 引用 | 用在哪 |
| --- | --- | --- | --- |
| `saveSettings` | 1 | 61 | `src\components\app\dialogs\buildSettingsDialogModel.ts`、`src\components\modal\SettingsModal.tsx`、`src\stores\useDesktopSettingsStore.ts` … |
| `mods`（组） | 46 | 15 | `src\components\login\LoginHost.tsx`、`src\components\modal\settings\pages\lxSources\useLxSourcesSettings.ts`、`src\components\panelTab\useLxCarrierAudio.ts` … |
| `videoBackground`（组） | 12 | 9 | `src\components\command-palette\commands\videoBackgroundCommands.ts`、`src\components\modal\settings\pages\VideoBackgroundPage.tsx`、`src\components\UnifiedPanel.tsx` … |
| `requestTranscodeFallback` | 1 | 5 | `src\components\modal\settings\pages\PlaybackPage.tsx`、`src\hooks\useTranscodeFallback.ts`、`src\services\localMusicService.ts` … |
| `getHtdemucsGpuWeights` | 1 | 4 | `src\services\analysis\beatThisGpu.ts`、`src\services\analysis\drumHits.ts`、`src\services\automix\stems.ts` … |
| `readKaraokeTakeWav` | 1 | 4 | `src\components\app\home\karaoke\KaraokeMineSurface.tsx` |
| `separateStems` | 1 | 3 | `src\services\automix\stems.ts` |
| `runtimeHealth`（组） | 3 | 3 | `src\components\selfcheck\useRuntimeHealth.ts` |
| `listAiModels` | 1 | 3 | `src\services\aiText.ts` |
| `startSongDownload` | 1 | 3 | `src\stores\useSongDownloadStore.ts` |
| `runBeatThis` | 1 | 2 | `src\services\analysis\beatThis.ts` |
| `getBeatThisGpuWeights` | 1 | 2 | `src\hooks\useSmartBeatAvailability.ts`、`src\services\analysis\beatThisGpu.ts` |
| `getSettings` | 1 | 2 | `src\components\modal\SettingsModal.tsx`、`src\hooks\useAppPreferences.ts` |
| `getBackgroundThrottlingState` | 1 | 2 | `src\components\app\backgroundThrottling\useBackgroundLyricHold.ts` |
| `getCoverCacheUsage` | 1 | 2 | `src\services\binaryAssetStore.ts` |
| `clearCoverCache` | 1 | 2 | `src\services\binaryAssetStore.ts` |
| `hasLocalCoverAsset` | 1 | 2 | `src\services\localCoverAssetUrl.ts`、`src\services\localCoverBinaryStore.ts` |
| `generateTheme` | 1 | 2 | `src\services\aiText.ts` |
| `fetchLyricProxy` | 1 | 2 | `src\services\lyricProxy.ts` |
| `setKeyCaptureActive` | 1 | 2 | `src\components\modal\settings\kit\KeyCapture.tsx` |
| `exportKaraokeTake` | 1 | 2 | `src\components\app\home\karaoke\KaraokeMineSurface.tsx` |
| `listKaraokeTakes` | 1 | 2 | `src\components\app\home\karaoke\KaraokeMineSurface.tsx` |
| `deleteKaraokeTake` | 1 | 2 | `src\components\app\home\karaoke\KaraokeMineSurface.tsx` |
| `onSongDownloadProgress` | 1 | 2 | `src\stores\useSongDownloadStore.ts` |
| `setAutomixEnabled` | 1 | 1 | `src\App.tsx` |
| `getAutomixModelsPresent` | 1 | 1 | `src\services\analysis\modelAvailability.ts` |
| `diagMark` | 1 | 1 | `src\services\automix\diag.ts` |
| `checkLegacyModels` | 1 | 1 | `src\components\modal\LegacyModelsPrompt.tsx` |
| `resolveLegacyModels` | 1 | 1 | `src\components\modal\LegacyModelsPrompt.tsx` |
| `onDebugMemorySample` | 1 | 1 | `src\services\debug\memorySamples.ts` |
| `getGpuPreferenceState` | 1 | 1 | `src\components\modal\settings\pages\graphics\GpuPreferenceRow.tsx` |
| `getKaraokeExclusiveAudio` | 1 | 1 | `src\karaoke\karaokeDesktopSettings.ts` |
| `setKaraokeExclusiveAudio` | 1 | 1 | `src\karaoke\karaokeDesktopSettings.ts` |
| `onBackgroundThrottlingChanged` | 1 | 1 | `src\components\app\backgroundThrottling\useBackgroundLyricHold.ts` |
| `getCacheDirectory` | 1 | 1 | `src\components\modal\SettingsModal.tsx` |
| `getAudioCache` | 1 | 1 | `src\services\audioCache.ts` |
| `hasAudioCache` | 1 | 1 | `src\services\audioCache.ts` |
| `saveAudioCache` | 1 | 1 | `src\services\audioCache.ts` |
| `setMediaCacheLimit` | 1 | 1 | `src\services\audioCache.ts` |
| `getAudioCacheUsage` | 1 | 1 | `src\services\db.ts` |
| `getAudioCacheStats` | 1 | 1 | `src\services\db.ts` |
| `clearAudioCache` | 1 | 1 | `src\services\db.ts` |
| `cancelTranscodeFallback` | 1 | 1 | `src\services\playbackRecovery\playableSourceService.ts` |
| `getCoverCache` | 1 | 1 | `src\services\binaryAssetStore.ts` |
| `saveCoverCache` | 1 | 1 | `src\services\binaryAssetStore.ts` |
| `removeCoverCache` | 1 | 1 | `src\services\binaryAssetStore.ts` |
| `saveLocalCoverAsset` | 1 | 1 | `src\services\localCoverBinaryStore.ts` |
| `removeLocalCoverAsset` | 1 | 1 | `src\services\localCoverBinaryStore.ts` |
| `testAiConnection` | 1 | 1 | `src\services\aiText.ts` |
| `readSongDownloadFile` | 1 | 1 | `src\services\localMusicService.ts` |
| `listSongDownloads` | 1 | 1 | `src\stores\useSongDownloadStore.ts` |
| `saveDownloadedSongCover` | 1 | 1 | `src\services\downloadedSongLibrary.ts` |
| `debugGetState` | 1 | 0 | — |
| `debugSetState` | 1 | 0 | — |
| `debugWriteRuntimeLines` | 1 | 0 | — |
| `onDebugMainLines` | 2 | 0 | — |
| `debugReportRendererMemory` | 1 | 0 | — |
| `resetCacheDirectory` | 1 | 0 | — |
| `removeAudioCache` | 1 | 0 | — |
| `clearLocalCoverAssets` | 1 | 0 | — |
| `segmentLyrics` | 1 | 0 | — |
| `getLoginDiagnostics` | 1 | 0 | — |
| `runLoginSelfCheck` | 1 | 0 | — |
| `saveKaraokeTake` | 1 | 0 | — |
| `pauseSongDownload` | 1 | 0 | — |
| `resumeSongDownload` | 1 | 0 | — |
| `cancelSongDownload` | 1 | 0 | — |
| `configureSongDownloads` | 1 | 0 | — |
| `debugGetRenderedFonts` | 1 | 0 | — |

## 要写 Android 原生的（native）

| 接口 | src 引用 | 为什么要重做 |
| --- | --- | --- |
| `setNativeTheme` | 8 | 文件/窗口/通知/加密这类宿主能力，Electron 的实现在 Android 上没有对应物 |
| `toggleFullscreenWindow` | 5 | 文件/窗口/通知/加密这类宿主能力，Electron 的实现在 Android 上没有对应物 |
| `openExternalUrl` | 3 | 文件/窗口/通知/加密这类宿主能力，Electron 的实现在 Android 上没有对应物 |
| `quitApp` | 3 | 文件/窗口/通知/加密这类宿主能力，Electron 的实现在 Android 上没有对应物 |
| `isWindowMaximized` | 3 | 文件/窗口/通知/加密这类宿主能力，Electron 的实现在 Android 上没有对应物 |
| `nativeBlurSupported` | 2 | 文件/窗口/通知/加密这类宿主能力，Electron 的实现在 Android 上没有对应物 |
| `setAppLocale` | 2 | 文件/窗口/通知/加密这类宿主能力，Electron 的实现在 Android 上没有对应物 |
| `isWindowFullscreen` | 2 | 文件/窗口/通知/加密这类宿主能力，Electron 的实现在 Android 上没有对应物 |
| `setWindowTransparentMode` | 2 | 文件/窗口/通知/加密这类宿主能力，Electron 的实现在 Android 上没有对应物 |
| `setPageZoomFactor` | 2 | 文件/窗口/通知/加密这类宿主能力，Electron 的实现在 Android 上没有对应物 |
| `chooseVideoExportPath` | 2 | 文件/窗口/通知/加密这类宿主能力，Electron 的实现在 Android 上没有对应物 |
| `reportDevicePixelRatio` | 2 | 文件/窗口/通知/加密这类宿主能力，Electron 的实现在 Android 上没有对应物 |
| `prepareVideoExportWindow` | 2 | 文件/窗口/通知/加密这类宿主能力，Electron 的实现在 Android 上没有对应物 |
| `restoreVideoExportWindow` | 2 | 文件/窗口/通知/加密这类宿主能力，Electron 的实现在 Android 上没有对应物 |
| `openVideoExportFile` | 2 | 文件/窗口/通知/加密这类宿主能力，Electron 的实现在 Android 上没有对应物 |
| `appendVideoExportChunk` | 2 | 文件/窗口/通知/加密这类宿主能力，Electron 的实现在 Android 上没有对应物 |
| `finishVideoExportFile` | 2 | 文件/窗口/通知/加密这类宿主能力，Electron 的实现在 Android 上没有对应物 |
| `abortVideoExportFile` | 2 | 文件/窗口/通知/加密这类宿主能力，Electron 的实现在 Android 上没有对应物 |
| `chooseSongDownloadDirectory` | 2 | 文件/窗口/通知/加密这类宿主能力，Electron 的实现在 Android 上没有对应物 |
| `startAlphaVideoExport` | 2 | 文件/窗口/通知/加密这类宿主能力，Electron 的实现在 Android 上没有对应物 |
| `onAlphaVideoExportProgress` | 2 | 文件/窗口/通知/加密这类宿主能力，Electron 的实现在 Android 上没有对应物 |
| `webUtils`（组） | 1 | 文件/窗口/通知/加密这类宿主能力，Electron 的实现在 Android 上没有对应物 |
| `openLegacyModelsFolder` | 1 | 文件/窗口/通知/加密这类宿主能力，Electron 的实现在 Android 上没有对应物 |
| `setPlaybackDisplaySleepBlockingActive` | 1 | 文件/窗口/通知/加密这类宿主能力，Electron 的实现在 Android 上没有对应物 |
| `chooseCacheDirectory` | 1 | 文件/窗口/通知/加密这类宿主能力，Electron 的实现在 Android 上没有对应物 |
| `minimizeWindow` | 1 | 文件/窗口/通知/加密这类宿主能力，Electron 的实现在 Android 上没有对应物 |
| `toggleMaximizeWindow` | 1 | 文件/窗口/通知/加密这类宿主能力，Electron 的实现在 Android 上没有对应物 |
| `closeWindow` | 1 | 文件/窗口/通知/加密这类宿主能力，Electron 的实现在 Android 上没有对应物 |
| `onWindowFullscreenChanged` | 1 | 文件/窗口/通知/加密这类宿主能力，Electron 的实现在 Android 上没有对应物 |
| `getWindowTransparentMode` | 1 | 文件/窗口/通知/加密这类宿主能力，Electron 的实现在 Android 上没有对应物 |
| `getPageZoomFactor` | 1 | 文件/窗口/通知/加密这类宿主能力，Electron 的实现在 Android 上没有对应物 |
| `getVideoExportFfmpegStatus` | 1 | 文件/窗口/通知/加密这类宿主能力，Electron 的实现在 Android 上没有对应物 |
| `chooseVideoExportFfmpeg` | 1 | 文件/窗口/通知/加密这类宿主能力，Electron 的实现在 Android 上没有对应物 |
| `clearVideoExportFfmpeg` | 1 | 文件/窗口/通知/加密这类宿主能力，Electron 的实现在 Android 上没有对应物 |
| `cancelAlphaVideoExport` | 1 | 文件/窗口/通知/加密这类宿主能力，Electron 的实现在 Android 上没有对应物 |
| `debugOpenLogs` | 0 | 文件/窗口/通知/加密这类宿主能力，Electron 的实现在 Android 上没有对应物 |
| `trashLocalAudioFile` | 0 | 文件/窗口/通知/加密这类宿主能力，Electron 的实现在 Android 上没有对应物 |

## 不提供的（drop）

- `openPerfCheck`　src 引用 2
- `getPerfCheckMetrics`　src 引用 2
- `applyPerfCheckChoice`　src 引用 1
- `logPerfCheck`　src 引用 1
- `finishPerfCheck`　src 引用 1
- `onPerfCheckState`　src 引用 1
- `onPerfCheckApply`　src 引用 1
- `sceneAcoustics`（组）　src 引用 3
- `sceneScreen`（组）　src 引用 1
- `onWallpaperModeChanged`　src 引用 1
- `onWallpaperTransparentRefused`　src 引用 1
- `onWallpaperEntryRequested`　src 引用 1
- `onWallpaperInputMonitorRequested`　src 引用 1
- `onWallpaperAccessibilitySuggested`　src 引用 1
- `getWallpaperDisplays`　src 引用 2
- `setWallpaperDisplay`　src 引用 0
- `onWallpaperDisplaysChanged`　src 引用 1
- `setWallpaperHitRegions`　src 引用 1
- `getUpdateStatus`　src 引用 7
- `checkForUpdates`　src 引用 2
- `markUpdateSeen`　src 引用 2
- `openUpdateReleasePage`　src 引用 1
- `downloadUpdate`　src 引用 2
- `quitAndInstallUpdate`　src 引用 1
- `onUpdateStatusChanged`　src 引用 3
- `hasNativeTrafficLights`　src 引用 1
- `setTrafficLightsVisible`　src 引用 1
- `consumeWindowPlaybackHandoff`　src 引用 3
- `submitWindowPlaybackHandoff`　src 引用 2
- `onWindowPlaybackHandoffRequested`　src 引用 2
- `getMainWindowClickThroughEnabled`　src 引用 2
- `setMainWindowClickThroughEnabled`　src 引用 1
- `setMainWindowClickThroughUnlockHover`　src 引用 4
- `getMainWindowAlwaysOnTop`　src 引用 3
- `setMainWindowAlwaysOnTop`　src 引用 4
- `onMainWindowClickThroughChanged`　src 引用 2
- `getObsBrowserSourceStatus`　src 引用 2
- `setObsBrowserSourceEnabled`　src 引用 1
- `regenerateObsBrowserSourceToken`　src 引用 1
- `publishObsBrowserSourceConfig`　src 引用 1
- `publishObsBrowserSourceClock`　src 引用 3
- `publishObsBrowserSourceAudio`　src 引用 2
- `getLyricApiStatus`　src 引用 4
- `setLyricApiEnabled`　src 引用 4
- `publishLyricApiData`　src 引用 2
- `onLyricApiStatusChanged`　src 引用 1
- `getDiscordPresenceStatus`　src 引用 3
- `publishDiscordPresenceSnapshot`　src 引用 3
- `getPlaybackSyncBridgeStatus`　src 引用 2
- `getVoiceInputPauseStatus`　src 引用 0
- `onVoiceInputStateChanged`　src 引用 2
- `onPlaybackSyncBridgeStatusChanged`　src 引用 2
- `onDiscordPresenceStatusChanged`　src 引用 2
- `onObsBrowserSourceStatusChanged`　src 引用 1
- `getGlobalShortcutBackend`　src 引用 1
- `setGlobalShortcuts`　src 引用 1
- `onGlobalShortcut`　src 引用 1
- `updateTaskbarControls`　src 引用 2
- `onTaskbarControl`　src 引用 2
- `openRemoteControl`　src 引用 2
- `toggleRemoteControl`　src 引用 2
- `closeRemoteControl`　src 引用 2
- `getRemoteControlAlwaysOnTop`　src 引用 1
- `setRemoteControlAlwaysOnTop`　src 引用 1
- `getRemoteControlWindowSettings`　src 引用 1
- `onRemoteControlWindowSettingsChanged`　src 引用 1
- `getRemoteControlPointerInside`　src 引用 1
- `setRemoteControlQueueExpansion`　src 引用 2
- `onRemoteControlPointerInside`　src 引用 1
- `publishRemoteControlSnapshot`　src 引用 3
- `getRemoteControlSnapshot`　src 引用 1
- `sendRemoteControlCommand`　src 引用 1
- `onRemoteControlCommand`　src 引用 4
- `onRemoteControlSnapshot`　src 引用 1
- `getStageStatus`　src 引用 2
- `setStageEnabled`　src 引用 1
- `regenerateStageToken`　src 引用 1
- `clearStageState`　src 引用 0
- `completeStageExternalPlayRequest`　src 引用 2
- `publishStagePlayerSnapshot`　src 引用 3
- `completeStagePlayerControlRequest`　src 引用 1
- `completeStagePlayerQueueRequest`　src 引用 1
- `completeStagePlayerSearchRequest`　src 引用 2
- `onStageSessionUpdated`　src 引用 1
- `onStageSessionCleared`　src 引用 1
- `onStageLyricsClockUpdated`　src 引用 2
- `onStageExternalPlayRequest`　src 引用 2
- `onStagePlayerControlRequest`　src 引用 2
- `onStagePlayerQueueRequest`　src 引用 2
- `onStagePlayerSearchRequest`　src 引用 2
- `hifi`（组）　src 引用 9

## 在 src 里没人用的

- `debugGetState`（通道 1 个）
- `debugSetState`（通道 1 个）
- `debugOpenLogs`（通道 1 个）
- `debugWriteRuntimeLines`（通道 1 个）
- `onDebugMainLines`（通道 2 个）
- `debugReportRendererMemory`（通道 1 个）
- `setWallpaperDisplay`（通道 1 个）
- `resetCacheDirectory`（通道 1 个）
- `removeAudioCache`（通道 1 个）
- `clearLocalCoverAssets`（通道 1 个）
- `segmentLyrics`（通道 1 个）
- `getLoginDiagnostics`（通道 1 个）
- `runLoginSelfCheck`（通道 1 个）
- `getVoiceInputPauseStatus`（通道 1 个）
- `saveKaraokeTake`（通道 1 个）
- `pauseSongDownload`（通道 1 个）
- `resumeSongDownload`（通道 1 个）
- `cancelSongDownload`（通道 1 个）
- `configureSongDownloads`（通道 1 个）
- `trashLocalAudioFile`（通道 1 个）
- `clearStageState`（通道 1 个）
- `debugGetRenderedFonts`（通道 1 个）
