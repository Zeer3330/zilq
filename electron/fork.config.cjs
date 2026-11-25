// electron/fork.config.cjs
//
// 本 fork 的身份与开关入口。想关更新、换应用 id、换更新仓库，改这里，不要去 main.cjs 里翻常量。
//
// 为什么单独一个文件：上游 0.8.0 把这几项写死在 main.cjs 里（WINDOWS_APP_USER_MODEL_ID /
// FOLIA_GITHUB_REPOSITORY / 更新通道），直接改那些行会让以后每次同步上游都在同一个地方冲突。
// 收在这里，合并上游时只需要处理一处。
//
// 改成「自己的项目」要动的三处（发布前）：
//   1. package.json 的 "name"（npm 包名）与 "productName"（Electron 显示名 + userData 目录名，
//      改了之后 %APPDATA%\Folia 不会自动搬，配置/登录态/曲库索引要手动迁）；
//   2. package.json 的 build.appId（electron-builder 安装包身份）；
//   3. 本文件的 appId（Windows 任务栏分组的 AppUserModelID，要和 build.appId 一致）。

'use strict';

module.exports = {
    /** Windows AppUserModelID。发布前和 package.json 的 build.appId 改成一致。 */
    appId: 'top.izuna.foliamajor',

    /**
     * 是否检查并下载更新。
     *
     * 默认 false：这是 fork，检查上游 release 出来的「新版本」是官方 Folia，
     * 点更新会把官方版装回来、覆盖自定义代码。等自己有发布仓库后再打开，
     * 并把 updatesRepo 指向自己的仓库。
     */
    updatesEnabled: false,

    /** updatesEnabled 打开后，electron-updater 从哪个 GitHub 仓库取版本。 */
    updatesRepo: null,

    /** 设置里「查看发布页」跳的地址。留空保持上游默认。 */
    releasesUrl: '',
};
