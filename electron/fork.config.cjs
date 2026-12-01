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
    appId: 'top.zilq.player',

    /**
     * 是否检查并下载更新。
     *
     * 打开后只认下面 updatesRepo 里自己的仓库，不再碰上游 release。
     */
    updatesEnabled: true,

    /**
     * electron-updater 从哪取版本和安装包。
     *
     * owner/repo 是发布仓库（必须 public）；镜像会拼在 github.com 前面，同时作用于 latest.yml 和
     * 安装包——国内直连 release 下载常常卡住，但代价是镜像也能改版本信息，介意就把 mirror 留空。
     * mirror 必须写成 `https://host/`（协议 + 结尾斜杠），写坏会被忽略并退回直连。
     *
     * 发布到哪个 tag 由 electron/updateChannels.cjs 里 realeco 通道的 rollingReleaseTag 决定
     * （当前 `stable`），`npm run publish:stable` 也从那里读，不在这里重复配。
     */
    updatesRepo: {
        owner: 'Zeer3330',
        repo: 'zilq',
        mirror: 'https://ghfast.top/',
    },

    /** 设置里「查看发布页」跳的地址（releases 根路径，tag 由通道自己的 rollingReleaseTag 拼）。 */
    releasesUrl: 'https://github.com/Zeer3330/zilq/releases',
};
