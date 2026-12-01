# 这个 fork 怎么用

这是 `chthollyphile/folia-major`（AGPL-3.0）的个人 fork：保留上游全部原生能力，同时按自己的需求改主页、后端和任何模块。

## 基线与同步

- 基线：`upstream-0.8.0` 标签（= 上游 `v0.8.0`，commit `3b91924 release: v0.8.0`）。
- `upstream` remote 指向镜像 `https://gh-proxy.com/https://github.com/chthollyphile/folia-major.git`（ghfast.top 会 403/429）。
- 本仓库是浅克隆（`--depth 1`），后续要 rebase/merge 上游时先补全历史：
  ```bash
  git fetch --unshallow upstream
  git fetch --tags upstream
  ```
- 同步上游的固定流程：
  ```bash
  git fetch upstream --tags
  git checkout main
  git merge v0.8.1          # 或任意上游 tag
  # 冲突预期集中在：electron/main.cjs（fork.config 的三处）、src/components/app/home/*（自定义页面）
  ```
- 自己的改动尽量收敛在下面列的文件里；必须动上游文件时，把改动做成**小而独立**的 patch，并在这个文件里登记（见下）。

## 身份与开关（已收口）

`electron/fork.config.cjs` 是唯一的身份/开关入口：

| 项 | 现值 | 说明 |
| --- | --- | --- |
| `appId` | `top.zilq.player` | Windows AppUserModelID；和 `package.json` 的 `build.appId` 一致 |
| `updatesEnabled` | `true` | 只认下面自己的仓库，不再碰上游 release |
| `updatesRepo` | `{ owner: 'Zeer3330', repo: 'zilq', stableTag: 'stable', mirror: 'https://ghfast.top/' }` | 发布仓库必须 public；`stableTag` 是固定滚动标签（每次发布覆盖同一个 release 的资产）；`mirror` 拼在 `github.com` 前面，同时作用于 latest.yml 和安装包，留空则直连 |
| `releasesUrl` | `https://github.com/Zeer3330/zilq/releases/tag/stable` | 「查看发布页」入口；以 `/tag/<tag>` 结尾时不再拼版本号 |

更新走**滚动 release + generic provider**：客户端只按固定地址 `<mirror>https://github.com/<owner>/<repo>/releases/download/stable/latest.yml` 读版本，下载也从同一个目录取，全程不碰 `api.github.com`（墙内不可达）。发布一条命令：

```bash
GH_TOKEN=<fine-grained token，Contents: Read and write> npm run publish:stable
# 先看计划：npm run publish:stable -- --dry-run
```

脚本 `build/publishStable.mjs` 以 `release/latest.yml` 为准（版本号/文件名都从它读，并核对 package.json），先删掉 release 里旧的 exe / blockmap / latest.yml 资产，再按「安装包 → blockmap → latest.yml」的顺序上传（元数据最后可见，避免出现查到新版本但下载 404 的窗口），最后直连回读线上 yml 校验版本。**版本号必须单调递增**，自己这条线走 0.9.x，别跟着上游写 0.8.1。

> 上游的 `.github/workflows/electron-release.yml`（push `realeco-release` 或手动 dispatch 触发）**不要用**：它做的是「按 commit message + realeco-release + package.json 三源校验后发正式版」，和这里的滚动 stable 不是一回事，跑起来会和我们的 release 打架。`realeco-release` 文件保持不动就行，别改它——改它就会触发那个 workflow。

改成「自己的项目」还要动 `package.json` 的 `name` / `productName` / `build.appId`（见 fork.config.cjs 顶部注释，注意 productName 变了 userData 目录会换、旧数据要手动搬）。

## 已登记的自定义改动

> 探索页已从模组搬进核心：见 `src/components/app/home/desk/` 与提交 56a7982 / i18n 补充。

| 文件 | 内容 |
| --- | --- |
| `electron/fork.config.cjs` | 新增：身份与开关 |
| `electron/updateChannels.cjs` | 新增 `resolveRollingTag` / `getReleaseAssetBase`：`updatesRepo.stableTag` 存在时稳定通道走 generic provider（可带镜像前缀）读滚动 release；`getReleaseUrl` 遇到已带 `/tag/<tag>` 的地址不再拼版本号 |
| `build/publishStable.mjs` | 新增：`npm run publish:stable` 把 release/ 下的 latest.yml + 安装包 + blockmap 覆盖到 rolling release，删同名旧资产、回读校验版本 |
| `electron/main.cjs` | 3 处：引入 fork.config；`FOLIA_RELEASES_URL` / `FOLIA_GITHUB_REPOSITORY` / `WINDOWS_APP_USER_MODEL_ID` 改读 fork 配置；`getCurrentReleaseChannel()` 在 `updatesEnabled=false` 时返回 `internal` 通道 |
| ~~`mods/explore/`~~ | 已删除：原型使命结束，探索页已进 `src/`（见下面三行） |
| `src/components/app/home/desk/` | 探索台页面（DeskPanel + deskTypes） |
| `electron/desk/` | 探索台后端：凭据存储、出网、酷狗/网易云客户端（自带 Cookie，不走宿主 provider） |
| `electron/main.cjs` `electron/preload.cjs` | `desk-*` IPC 与 `electron.desk` 暴露 |
| `build/doctor.mjs` | 新增：打包前环境体检（工具链 / 可下载资源 / 构建产物 / 网络 / 打包器缓存），`npm run doctor`，`--fix` 补全能自动补的 |
| `packaging/ffmpeg/fetch-ffmpeg.mjs` | 下载加两个超时（响应 / 传输）与国内代理回退（直连 → gh-proxy.com → ghproxy.net）：上游只有直连且无超时，墙内会一直挂着 |
| `build/buildMnnRuntime.mjs` | MNN 源码拉取加代理回退与 10 分钟超时，中断后留下的 HEAD-less 缓存改为原地重拉；commit 校验与 UTF-8 patch 不变 |
| `electron/main.cjs` `electron/preload.cjs` `electron/analysis/host.cjs` | 运行期自检：扫描资源 IPC、`runtimeHealth` 暴露、模型补下载到 `userData/components/models` 并作为分析 worker 的第二候选目录；`getGpuPreferenceState` 多回一个适配器数量供核显提醒判断 |
| `build/beforePack.cjs` `build/afterPack.cjs` | `FOLIA_LITE_BUILD=1` 时跳过 MNN 编译、Steam Audio 与 Apple Music 伴侣程序下载/校验，配套 `npm run build:electron:lite`：没有 cmake/MSVC/cargo 的机器也能打包 WebGPU 版 |
| `electron/modSystem/bundledModsSeed.cjs` | 新增：随安装包带的社区模组（`build/bundled-mods` → `resources/bundled-mods`）首次启动时播种到 userData/mods 并打开社区开关；按目录 id 去重、不覆盖用户改过的、指纹变了补新的 |

## 模组兼容（改源码也不弄丢社区模组）

模组系统与社区市场**保留**，而且改核心源码不会天然弄坏它——模组走的是公开契约，签名验的是模组文件而不是宿主。会弄坏它的只有这几类改动，避开即可：

**保护清单（这些文件决定了模组能不能装、能不能跑）：**

| 文件 | 作用 | 改动纪律 |
| --- | --- | --- |
| `electron/modSystem/foliumShared.json` | 契约版本（`foliumOneVersion` 1.10）、权限表、额度限制的**唯一来源** | 只增不删；删掉任何权限/能力都会让用到它的模组直接报错 |
| `electron/modSystem/manifest.cjs` | mod.json 校验 | 不要收紧校验规则 |
| `electron/modSystem/modSignature.cjs` / `trustedKeys.cjs` | 官方签名与信任键 | 不动；动了社区模组全变「未验证」或拒载 |
| `src/components/visualizer/registry.tsx` 等各注册表宿主实现 | 模组注册的动画/页签/命令真正挂载的地方 | 可以加自己的入口，不要删上游注册表的成员 |
| `shared/folium*`、`mods/folium.d.ts` | API 契约与类型 | 跟着上游走，不自行改语义 |

**版本号纪律**：模组清单里的 `folia: ">=0.8.0"` 这类范围是拿应用版本（package.json `version`）比的。
fork 里请让 `version` 跟着上游基线走（合并 v0.8.1 就写 0.8.1），别自己发明 1.0.0——
版本跳出范围会让一批模组进入「不自动加载」，只能手动「仍然尝试加载」。

**自己的新功能放哪**：核心改动（`src/`、`electron/`）随便做，模组在 ShadowRoot 里自己渲染、
只走公开 API，核心加页面/加后端能力不影响它们。反之亦然：想让某个能力同时给模组用，
就往 foliumShared.json 里加权限、往注册表里加成员——这就是上游自己的扩展方式。


## 音源的排行榜基础样式（'lead-grid'）

任何音源想让自己的榜单/歌单区块长得像排行榜，只要两件事：

1. section 写 `form: 'lead-grid'`（首项跨整行做大卡，其余三列等大卡）；
2. 每个 collection 条目带 `preview: { title, artist?, song?, coverUrl? }[]`（前三首；首项最多六首）。

宿主渲染规则（`src/components/app/home/explore/ExploreSections.tsx` 的 `GRID_LEAD` / `GRID_PAGE`
＋ `ExploreGrid.tsx`）：
- **翻页**：第一页放 7 项（首项大卡 + 六个等大卡，三列正好两行），之后每页 9 项全是等大卡；
  标题行右侧两个圆形箭头翻页，到头变灰。区块条目超过 7 个才出箭头。音源给多少项都行，
  越多翻页越多（酷狗现在是 16 个榜，两页）。
- 封面取第一个带 coverUrl 的 preview 行（没有才退回集合封面），正方形，后面两层错位叠片；
- 左下角压播放量（collection.playCount，按万/亿格式化）；
- 每行是歌曲行：点行进播放、右侧两个按钮「立即播放 / 下一首播放」（`playback.enqueueTrack`）；
- 没有 preview 的条目退回封面 + 副标题，不破版。

## 音源的卡片行（'row'）与播放量

`row` 形态（横向一行卡片、标题右侧滚动箭头）是宿主通用样式，音源侧只要：

- section 写 `form: 'row'`；
- 想让卡片显示热度，就把集合的 `playCount` 给出来（`FoliumSourceCollection.playCount`）。

宿主规则（`ExploreRow.tsx`）：集合条目**有 playCount** 时，封面左上角压一枚半透明播放量徽标
（万/亿，和平台自己画的位置一致），并且**标题下不再显示副标题**（避免「歌单 / 群星」这类噪音）；
没有 playCount 的条目保持原样（封面 + 标题 + 副标题）。酷狗的「推荐歌单」就是这套。

> 改名注意：区块顺序由 `folia_explore_memory`（localStorage）按**标题**记忆，改过标题的区块会被
> 当成新区块排到最后。改名后清一次该键（或整个 localStorage）即可恢复音源给的顺序。

## 音源的「自适应卡片行」（'row-fit'）

`row-fit` 是这一版加的形态，专给「推荐歌单」这种卡片行：卡片按容器宽度**自适应**，铺满一行不
留半张被切掉的卡；放不下的转下一页，标题右侧的圆形箭头翻页。

音源侧只要：section 写 `form: 'row-fit'`；集合带 `preview`（前三首，`song` 能不填就只显示文字）：

- 宿主按容器宽度算一行放几张（最小卡宽 150px、间距 20px），卡片平分整行宽度；
- 一页放不下的进下一页，最后一页不满时**留空位**，剩下的卡不会被拉大；
- 卡片指上去时封面换成深色面板：歌单名 + 集合的 `subtitle`（酷狗用它写「今天从《X》听起」）+
  前三首编号歌名，行可点播（队列就是这三首），右下角播放钮放整张歌单的前三首；
- 没有 `preview` 的条目指上去没有面板，行为与普通 `row` 一致。

酷狗的实现：`special_recommend` 拿歌单 → 每个歌单一次
`playlist_track_all`（`id = global_collection_id`, `page: 1`, `pagesize: 3`，限流并发 4）拿前三首。
这条接口的一条只有 `name`（「歌手 - 歌名」），要按第一个 `" - "` 拆成歌名和歌手；
`mobiles /api/v3/special/song` 那条没有封面，别用来取首曲封面。

## 许可（AGPL-3.0）

- 自己用、改、部署：随便，没有义务。
- **把构建产物给别人装，或自建服务给别人用**：必须以 AGPL-3.0 提供完整对应源码（含你的修改）。所以这个 fork 本身要开源（比如推到自己的 GitHub 公开仓库），这也是「个人项目」的默认形态。
- 保持 `LICENSE` 与上游版权声明不动；自己的新增文件可以标注同样以 AGPL-3.0 发布。

## 已知环境事实（这台机器）

- 打包前先跑 `npm run doctor`：查工具链（Node/cmake/MSVC/cargo）、可下载资源（模型 hash、ffmpeg、MNN、Steam Audio）、构建产物（dist 是否过期、dist-mods 与 `FOLIA_BUNDLED_SOURCES` 是否一致）、网络可达性、electron-builder 缓存。`npm run doctor -- --fix` 补能自动补的，`--only=ffmpeg` 之类限定单项，`--json` 出机器可读结果。
- Node 24 便携版：`F:\Program\tools\node-v24.22.3-win-x64`（系统 Node 是 22，别升级它）；启动用仓库根的 `dev-node24.cmd`。
- 启动前要去掉 `ELECTRON_RUN_AS_NODE`（这台机器的全局环境变量里有它），否则 electron 被当纯 Node 跑。
- npm 安装：`--registry=https://registry.npmmirror.com --allow-remote=all`；Electron 二进制需手动 `node node_modules/electron/install.js`（带 `ELECTRON_MIRROR`）。
