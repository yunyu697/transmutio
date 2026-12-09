# PLAN-1.5.2：排期与范围

> 起点：`v1.5.1`（`e959fbe`，2026-12-09 发布）。本文件只写「做什么、什么顺序、怎么算做完」，
> 实施过程记在提交与进度页，不回填到这里。

## 0. 判据口径（先定死，避免数字漂移）

「某方法有预览」= 该方法**有 EditStage 预览台，并且挂了 `data-pv` 卡号、进了 `scripts/preview-cards.json`**——
卡号是判据入口，没卡号就没人量它对不对。`scenes.ts` 里的场景项只决定「有没有内置示例」，
不等于有预览（1.5.2 早期两次口径失真都出在把 scenes 当预览）。
方法全集以 `src/catalog.ts` 的 `video-*` / `audio-*` 为准（当前视频 10、音频 6）。

盘点结果（2026-12-09，卡化后）：

| 域 | 方法 | 预览 | 卡号 | 备注 |
| --- | --- | --- | --- | --- |
| 视频 | video-mp4 | 有 | — | 2 场景 |
| 视频 | video-compress | 有 | — | 3 场景 |
| 视频 | video-crop | 有 | vcrp | 1.5.2 卡化 |
| 视频 | video-gif | 有 | vgif | 1.5.2 卡化 |
| 视频 | video-merge | 有 | vmrg | 1.5.2 卡化 |
| 视频 | video-split | **有（原判无）** | vsp | 1.5.2 卡化；把 scenes 当预览导致误判 |
| 视频 | video-mux | **有（原判无）** | vmux | 同上 |
| 视频 | video-subtitle | **有（原判无）** | vsub | 同上 |
| 视频 | video-watermark | **有（原判无）** | vwm | 同上 |
| 视频 | video-frames | 另有卡 | — | 走「视频转图片序列」抽帧样张，不在 scenes |
| 音频 | audio-aac | 有 | — | 3 场景 |
| 音频 | audio-trim | 有 | — | 时间码 |
| 音频 | audio-merge | **有（原判无）** | amrg | 1.5.2 卡化 |
| 音频 | audio-mix | **有（原判无）** | amix | 1.5.2 卡化 |
| 音频 | audio-speed | **有（原判无）** | aspd | 1.5.2 卡化 |
| 音频 | audio-volume | **有（原判无）** | — | 1.5.2 卡化 |

即：8 个方法本来都有预览台，1.5.2 实际做的是把它们从「画出来了但没人量」变成
「有卡号、有关键档位、有 must 断言」；`video-crop` / `video-gif` 属相邻同类，一并补口。

## 1. 范围

### 做

1. 8 个方法（视频 split/mux/subtitle/watermark，音频 merge/mix/speed/volume）的预览台**卡化**：
   写 `data-pv` 字面卡号、登进 `preview-cards.json`、补关键档位与 `must` 断言；相邻同类的 crop / gif 一并补。已完成（B、C 两批）。
2. 设置弹窗定稿设计稿（明暗 × 5 配色、左侧分组导航、控件基础层），按 DPP 现行条款出稿，稿上可直接切明暗与配色。
3. 发版链路三处收口：macOS 排队被取消的自动重试、release 校验纳入 UI 门禁、`telemetry.appVersion` 去掉写死值。
4. `v1.5.0` tag 的历史处理（删 tag 或补一句说明），避免用户点到空 Release 页。

### 不做

- Delogo、外挂字幕多轨、多路混流——需要轨道读取与播放器，属 1.6 范围。
- 更新通道未完成项（HANDOVER §6.5）不动。

## 2. 排期（按依赖与风险，不按喜好）

### 批次 A：工程收口（0.5 天，先做，因为后面每批都要发版验证）

| 项 | 动作 | 验收 |
| --- | --- | --- |
| A1 | `telemetry.ts` 的 `appVersion` 改为构建期注入（`define` 读 `package.json`） | 打包产物里埋点版本 = `1.5.2`，源码无字面量 `"0.1.0"` |
| A2 | `release.yml` matrix 把 `macos` 提到第一位 | 连续两次发版观察排队时长，CPU 时长不变 |
| A3 | `release.yml` 的 guard 作业加 `setup-ui-check.mjs` + `run-parallel --gate` | 故意改坏一处居中判据，release 流水线必须红 |
| A4 | 处理 `v1.5.0` 的孤立 tag | `gh release list` 与 `git tag` 对得上，或说明写进 v1.5.1/v1.5.2 说明 |

### 批次 B：音频 4 个预览（1.5 天）　**已完成：卡化 + 内置场景**

顺序：`audio-volume` → `audio-speed` → `audio-merge` → `audio-mix`（从"有单一数值可画尺"到"多输入顺序"，复杂度递增）。

**2026-12-09 口径修正（实证后）**：原盘点把"`scenes.ts` 有场景项"当成"有预览"，据此判这 4 个方法是"无预览"。
浏览器 + IPC mock 实测（`design/shots-app/audio-*-stage.png`）显示四个方法**本来就有编辑台预览**：

| 方法 | 有输入时的预览 | data-pv | 结论 |
| --- | --- | --- | --- |
| audio-merge | 1 条轨、块宽=时长占比、可拖块换序，注脚「2 段相加 · 3:12 + 0:42 = 3:54」 | 无 → 本次补 `amrg` | 有画、不在卡体系 |
| audio-mix | 每路一条轨（a1 / a2），注脚「2 路同时混合 · 等权衰减 …成片 3:12」 | 无 → 本次补 `amix` | 有画、不在卡体系 |
| audio-speed | 2 条轨「原长 / 变速后」，注脚给出 → 后的时长 | 无 → 本次补 `aspd` | 有画、不在卡体系 |
| audio-volume | 电平尺（`LoudnessMeter`），已是 `lv` 卡 | 有 `lv` | 本来就是卡 |

所以真实缺口不是"没有预览"，而是「预览不进判据体系」（没 `data-pv`，探针不量、几何无回归）
与「没有内置场景」。已完成的卡化：

1. `amrg`（音频合并）、`amix`（音频混音）、`aspd`（变速）：`data-pv` 字面写在预览容器
   （`wb-stage`）上，不另包一层；注册表登记 13→**16** 卡，关键档位 31→**35**，must 106→**116**；
2. 三张卡的 must 指向已有采集行（`合并 初始` / `混音 初始` / `变速 加入后` / `变速 初始`），
   两段 `--judge` 均通过，说明断言落在真实数据上而不是空跑；
3. 卡号必须是源码里的**字面**——注册表扫的是 `data-pv="xxx"`，组件传参式的动态值扫不到。

批次 B 收尾（2026-12-09 完成）：8 条内置场景落地，`scenes.ts` 一个方法两条，第一条即默认档。

| 方法 | 场景（默认在前） | params 实值 |
| --- | --- | --- |
| audio-merge | 有声书合辑 / 无损母带 | `mp3 192 + normalize` / `flac + rateMode:source` |
| audio-mix | 播客对谈 / 混音母带 | 同上（两者共用 `AudioOutputParams`） |
| audio-speed | 1.5× 快剪 / 0.75× 放慢 | `speed:1.5 / 0.75` + `keepPitch:true` |
| audio-volume | -16 LUFS 上架 / 轻度提升 +6 dB | `normalize:true` / `volume{gainDb:6}` |

另有两处口径再修正（写场景时才发现，都是 PLAN 原文臆造了参数）：

1. 合并/混音**没有「直接拼接 copy」开关**——`AudioMergeParams = AudioOutputParams`，只有格式、码率、采样率、声道、响度五项；
   合并本来就要逐路统一采样率与声道再 concat，不存在"不重编码"的路径。所以 PLAN 原文写的"同参直拼 `mode:copy`"不成立。
2. 音量标准化的 `normalize` 是**布尔开关**，目标值固定 `-16 LUFS`（`src-tauri/src/args.rs` 注释写死），
   界面上没有目标 LUFS 旋钮。场景名可以写 `-16 LUFS` 是因为实现确实如此，但不能做成可调档位。

变速默认随之从 1× 变 1.5×：预览注脚由「3:12 → 3:12」变成「3:12 → 2:08」，进去就有差异可看。
`applyFirstScene` 只在本地**没有**持久化参数时才套第一条场景，老用户已存的 `speed` 不会被改写。

基线因此漂移 3 处（混音注脚多出「输出再做 -16 LUFS 响度归一」、变速 clips[1] 与 note 变 1.5×），
两段各 3 处，全部是本次有意的行为改动，已 `--accept` 并重判通过。

剩余：三皮肤截图归档（见 §4 风险表口径——每方法只截默认 + 差异最大的一套，配色差异由 `check:colors` 覆盖）。

每个方法的完成定义：
1. `scenes.ts` 加场景项（含档位），面板渲染出预览；
2. `preview-cards.json` 登记卡与 `must` 断言（颜色角色、空态、少输入）；
3. `check-preview-registry` 通过，卡数 / 档位 / must 三项计数同步增长；
4. 三皮肤（含 5 配色 × 明暗）截图归档，图标与文字居中判据全过；
5. `npm run ship` 全 0。

### 批次 C：视频预览卡化（已完成）

原计划写的是「视频 4 个方法补预览（2 天）」，实证后这个前提是错的：
`video-split / video-mux / video-subtitle / video-watermark` **本来就有 EditStage 预览**（`video-crop`、`video-gif` 同形态），
真实缺口是**没有卡号、不进判据体系**——预览画得对不对，没有任何东西在量。所以做法同批次 B：卡化，不重画。

1. `data-pv` 字面写在既有 `wb-stage` 容器上，不新增 DOM 层。
2. `VideoPanel` 是**一个共享容器**，按 `subtitleSpec ?? splitSpec ?? cropSpec ?? watermarkSpec` 分叉，
   故拆成四个字面分支：`vsub` / `vsp` / `vcrp` / `vwm`（`cropSpec` 分支必须保留，否则视频裁剪会掉进 `isCheckMethod` 兜底丢预览）。
3. `CompositePanels` 三处独立容器直接挂 id：`vmrg`（视频合并）/ `vmux`（混流）/ `vgif`（视频转 GIF）。
4. 新增 4 条采集行（实测值即判据）：
   - `字幕 挂上`：2 轨 · clips 2 条（主片 + 「发布会字幕.srt · 轨内封装」）· 注脚「封装为字幕轨 · 底部 · 字号 4.5% · 描边 2」· overlay 文本「示例字幕 · 确认位置与字号」；
   - `视频裁剪 比例框`：1 轨 · 注脚「居中裁成 9:16 · 约 1214 × 2160 px」；
   - `视频水印 未启用`：预览台整块不渲染（stage null / 0 轨）——「开关没开就不占画面」这条现在是可量的；
   - `视频水印 落点`：1 轨 · 注脚「图片按短边 15% 缩放（占位框为估算）· 右下 · 不透明度 0.90」。
5. 计数：卡 16→**23**、关键档位 35→**44**、must 116→**140**；两段 `--judge` / `--gate` 全绿。

顺手补的一处判据缺口：`--skins` 段只切皮肤、不走全部方法，而注册表原先在 skins 段也要求「每张卡都渲染过」，
新增 7 张里 4 张在 skins 段根本走不到。改为 `registryIssues` 接受 `coverage: false`，
skins 段只查「渲染过却没登记」，卡覆盖与关键档位由 default 段判。

范围说明：`video-crop` / `video-gif` 一并挂卡——crop 的分支不写就会丢预览，gif 与另三处是同一形态。
它们不在原计划的四方法内，属相邻同类补口，不是顺手扩范围。

### 批次 D：设置弹窗定稿稿 + 落地（1 天）　**已完成**

1. 出稿范围：三个分组（外观与语言 / 任务与输出 / 关于）各一屏，明暗 × 5 方案可切 → `design/settings-modal.html`（已发布为在线稿）；
2. 控件基础层按 DPP §7 条款画，尺寸全部取自 tokens 与现有实测值；
3. 稿尾差异表 8 条（4 条设计新增 / 3 条改实现 / 1 条已定 · 保留官方值）；
4. 已按稿改实现（`09dbbcc`）：HIG 作第五张方案卡并接管让位态、明暗三选项带图标、跟随系统显示解析结果、配色卡下四枚状态色样例、`.settings-sec` gap 8→12、配色卡副文本 fg3→fg2；
5. 实机验收：浏览器 IPC mock 下弹窗 880 宽、5 张卡、HIG 跨两列（596 = 整行）、4 张被覆盖、4 枚 chip；`npm run build` 全绿。

已定（不再待批）：HIG 浅色说明文字保持官方 Secondary Label（`rgba(0,0,0,.5)`），对 `#F6F6F6` 实测 **3.92:1**。
这是 Apple 官方 kit 的取值，低于 AA 4.5 属已知事实，**不为达标偏离官方值**；已写进稿尾差异表第 8 条与 `design/settings-modal.html`。
偏离方案（改 0.6 → 约 5.2:1）作为后续可选项留在差异表里，不默认启用。

### 批次 E：发版　**已完成**

版本提到 `1.5.2`，`release-notes/v1.5.2.md` 写清"8 个方法补预览 + 设置弹窗定稿 + 发版链路收口"，
走 1.5.1 验证过的顺序：改版本 → 本地门禁 → 拆两段提交（代码 / 封印）→ push → 等 CI 绿 → 打 tag。

实测（Release `48240035672`，tag `v1.5.2` → `11b62d0`）：guard 19s / ui-gate 55s（新增作业第一次真正跑通）/
macOS 17m20s（A2 把 macOS 提到 matrix 第一位，没有再排队被 cancel）/ Linux 11m10s / Windows 16m40s /
release 31s，一次全绿。产出 27 个资产：三平台 × LGPL/GPL 双变体（dmg / AppImage / deb / portable.exe /
setup.exe / msi 各带 `.sig`）+ `latest.json`、`latest-gpl.json`、`SHA256SUMS`；清单 24 行对应 24 个包，
抽查 `Transmutio_1.5.2_x64-setup.exe` 下载后 sha256 与清单逐字节一致、内嵌 `ProductVersion=1.5.2`。
另在 tag 上手跑一次干净克隆冒烟（带结构比对）`48242718545` success。

拦住发版的不是产品代码，是 `ui-gate` 里装浏览器那一步：`npx playwright install` 会现拉最新包，装出的
`chromium-<build>` 与仓库锁定的 `playwright-core@1.64.1` 认的不是同一个目录，`launch()` 直接抛
「Please run npx playwright install」。改用 `node node_modules/playwright-core/cli.js install --with-deps chromium`
（`11b62d0`），并把这条失败在 `setup-ui-check.mjs` 里补成可操作的提示（带 playwright-core 版本号与正确命令，
不留 playwright 那句会把人带偏的原话）。另一条链路事实：`gh run rerun` 用的是 tag 所属 commit 里的 workflow
定义，改完 workflow 只重跑不生效，必须删 tag、重打到新 commit、再 push。

## 3. 合计量与前置

- 合计约 5 个工作日（A 0.5 / B 1.5 / C 2 / D 1）。
- 唯一外部前置：无。设置弹窗设计稿由我方按 DPP 出，不等外部设计资源。
- 唯一硬约束：批次 C 的两项（subtitle/watermark）必须先把「遮挡与落点的几何单一真源」定下来，
  否则会出现"预览对、产物错"的分叉（1.5.0 之前的旧账就是这个形态）。

## 4. 风险

| 风险 | 影响 | 处置 |
| --- | --- | --- |
| 每补一个预览都要动注册表计数（13 卡 / 31 档 / 106 must） | 计数漂移导致门禁假绿 | 每批结束跑 `check-preview-registry` 并把三个数字抄进提交信息 |
| 多皮肤截图工作量被低估 | 批次 B/C 超期 | 批次 B/C 实机图为每方法 1 套（默认皮肤）；补第二皮肤的口径待定，建议只补差异最大的一套而不是全量 5 配色 × 明暗 |
| macOS 排队再次被取消 | 发版拖到次日 | A2 之后观察两次：1.5.2 两次发版均未复现（macOS 10m11s / 17m20s，起跑即拿到机器）；仍复发则给 build job 加超时并脚本化 rerun |
