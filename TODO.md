# TODO — Transmutio

本文件是**唯一待办清单真身**（条目只增不删，改的是状态）。分批计划、每批方案与实现口径在
`design/PLAN-1.9.md`；发版读数与取证在 `design/audit-report-1.5.2.md`、`design/audit-ledger.md`。

状态词：`待开工` · `进行中` · `待验收` · `已完成` · `挂账`
统计：**待办 68 · 待开工 0 · 进行中 0 · 待验收 0 · 已完成 66 · 挂账 2**

---

## 一、本批（批 R → 1.9.8，已收口）

| ID | 内容 | 出口判据 | 状态 |
| --- | --- | --- | --- |
| P-47 | 三窗全关时进程不退出：`ExitRequested` 来了、`Exit` 没来，进程挂着 | `ExitRequested` 后 1.2 s 仍未走到 `Exit` 就落盘收尾并 `exit(0)` | 已完成（机侧 `exitMs=1494`，trace `exit-watchdog fired` 距请求 1202 ms；主窗路径回归 267 ms 未触发兜底） |
| P-48 | 选中预设后参数栏常驻一行 `scene.why`（「多图合成，0.2 秒一帧」等），26 屏里 3 段 | 选中预设不再多一行解释；`why` 只留在 chip 的悬停提示里 | 已完成（`probe69` 26 屏常驻说明 33→30 段，3 段 `why` 归零） |
| P-49 | 编码器状态行带评价「试编通过，可以使用。」，与 Field 的 tag「可用」重复 | 改成只报状态 | 已完成（机侧读「LAME · MP3 · 试编通过。」） |
| P-50 | 「跟随系统」修过但没有任何常驻判据盯着 | `probe70-follow.mjs` 四步判据 + 收尾弹窗已关 | 已完成（5/5 通过） |
| P-54 | 本机 D 盘写满（0.39 GB）致出包失败，rustc 报 `E0463 can't find crate` 误导成依赖问题 | 清掉 cargo 增量缓存后出包恢复；D 盘留出可用空间 | 已完成（删 `src-tauri/target/debug/incremental` 25.75 GB；D 盘可用回到 4.46 GB） |

## 二、已实证结案（不改产品代码，留判据）

| ID | 内容 | 结论 | 状态 |
| --- | --- | --- | --- |
| P-52 | 「跟随系统」被报失效 | 1.9.7 官方包实测：`immersiveDark` 跟随系统=0 / 手选深色=1 / 回跟随=0；Web 层 `data-theme` light→dark→light。三条一致，**不复现**；已由 P-50 判据防回归 | 已完成 |
| P-53 | 「26 屏 33 段常驻说明」当批主题 | 拆开看：23 屏是主区空态正文（合规空态）、1 段 checkbox label、1 段编码器状态（→ P-49）、3 段预设 `why`（→ P-48）、1 段空态 hint | 已完成 |

## 三、挂账

| ID | 内容 | 出口判据 | 状态 |
| --- | --- | --- | --- |
| P-51 | `dist-artifacts` 里 1.5.0 三件套（15,612,138 B）+ 2 个 `installer.generated.nsi` 长期留着 | 发版链空闲窗口列清单后不可逆删除，只留 1.9.x 与 `SHA256SUMS` | 已完成（2026-12-26 列清单后删 1.5.0 三件套 + `lgpl` 的 nsi 共 15,646,389 B，`dist-artifacts` 总量 31,767,524 → 16,121,135 B，只剩 1.9.8 三件套 + `installer.generated.nsi` + `SHA256SUMS`；1.9.7 三件套此前已清） |
| P-13 | Windows 端共存安装（与已装版本同机器） | 便携包给出不冲突路径（不写注册表、不装）；安装版之间同机并存并入 P-78 | 已完成（2.0.0 便携包 `data\` 落 exe 旁、`%APPDATA%` 零写入；安装版同机并存由 P-78 跟踪） |
| P-14 | 托盘常驻 / 完成通知 | 托盘常驻由 P-77 落地；完成通知拆出为 P-82 | 已完成（P-77：`available=true`、关窗驻留、两条退出路径均真退出；完成通知转 P-82） |

## 四、已完成

P-01 ~ P-46 见 `design/PLAN-1.9.md` 第一节待办总表（批次 A~Q 全部 ✅，最新到 1.9.7）。

## 五、发版落地（v1.9.8）

- 提交 `d499c3a`（16 文件 +463/−106）→ 前台推送十四道门禁全绿（含引导页 201 PASS / 0 FAIL）。
- CI 三绿：`frontend` / `ui-headless` / `backend` 全 success（run `51930589391`）；预览冒烟 `51930589396` success。
- `v1.9.8` 标签 → Release 工作流 run `51931544369` 全绿（guard / ui-gate / windows / linux；macOS 按 P-12 常态不发），Release **23 资产 / 204,739,925 B**，CI 出 portable 7,766,528 B（与本地 8,062,976 B 的差异为既有 DP-32）。
- 交付件：分发 zip `Transmutio-GPL-1.9.8-portable-win-x64.zip` 3,956,301 B / sha256 `6dfac52a…1797fa`（本机官方 CLI 产物打包，验收以它为准）+ 两张机侧原图。
- 坑台账：DT-2394（磁盘满被 rustc 报成 `E0463`）、DT-2395（探针收尾关浮层没断言）已入库并推送，未推送提交数 0。

## 六、本批（批 S → 1.9.9，已发版）

| ID | 内容 | 出口判据 | 状态 |
| --- | --- | --- | --- |
| P-55 | `arm_exit_watchdog` 只在 `probe67` 的读数里体现，源码侧没人盯着：以后重构把 `ExitRequested` 分支的兜底摘掉，门禁全绿、机侧不重跑就发现不了 | 新增 `scripts/check-shutdown-watchdog.mjs` 进 `npm run build`：断言兜底挂在 `ExitRequested` 分支、`swap` 去重、时长在 800–3000 ms、落盘在 `close_sequence`；带坏输入自证（摘掉兜底/改时长/挪分支各自判红） | 已完成（`--self-test` LF / CRLF 两种换行各跑 5 种坏输入各自判红、好输入 0 命中；`npm run build` 与 CI `ui-headless` 均绿） |
| P-56 | 一批的机侧取证要连跑三条探针、手工拼三次起包与关窗，每条都要盯 `visibleMs=0`，容易漏跑或漏看 | 新增 `design/audit/onbox-check.ps1 -Exe <包>`：一条命令跑完「三窗关窗退出 → 跟随系统 4 步 → 26 屏矩阵」，汇总成一份 JSON + 一句结论，任一条红即退出码 1；全程屏幕外 | 已完成（1.9.9 官方包一条命令全绿：三窗 `exitMs=1356`、跟随 5/5、26 屏 0 红、`visibleMs=0/fgKept=True`） |
| P-57 | 底栏 `.fh` 空态返回 `""`、`.fh:empty` 不占位，是批 Q 定的设计，但没有断言：有人往空态塞句子照样全绿（1.9.7 的「催人点开始」就是这么进来的） | `probe69` 增一条互斥断言：`fh === ""` 时 `fhH` 必须为 0、`fh !== ""` 时 `fhH` 必须 > 0，计入 checks 与退出码 | 已完成（26 屏「底栏空高不互斥 0 屏」；唯一有字的「音视频混流」`fh=17px` 即另一侧样本） |
| P-58 | 「26 屏里 25 屏底栏留空」被当成待收口问题 | 复核：25 屏都是空态（没文件），`.fh` 返回空串、高度 0 是批 Q 的设计；有文件态底栏有读数（1.9.7 交付图 `p70-conv-files` 已证）。**不作主题**，改由 P-57 钉住 | 已完成 |

### 发版落地（v1.9.9）

- 首推 `878e766` 在 CI 的 `ui-headless` 红：新判据自证按 LF 写替换目标（`"    1200\n"`），CI 检出后 `.rs` 是 CRLF，一条都改不到，报「没改到源码」——自证抓到了自己。修法 `17116db`（替换目标不带行尾 + LF / CRLF 两份各跑 5 种坏输入），编号回填 `4b82e4a`。
- CI 三绿：`frontend` / `ui-headless` / `backend` 全 success（run `51938807883`）；预览冒烟 `51938808002` success。
- `v1.9.9` 标签 → Release 工作流 run `51939688427` 全绿（guard / ui-gate / windows / linux；macOS 按 P-12 常态不发），Release **23 资产 / 204,736,584 B**，CI 出 portable 7,766,528 B（与本地 8,062,976 B 的差异为既有 DP-32）。
- 交付件：分发 zip `Transmutio-GPL-1.9.9-portable-win-x64.zip` 3,955,869 B / sha256 `17a46f99…d610f10`（本机官方 CLI 产物打包，验收以它为准）+ 一张机侧原图。
- 坑台账：DT-2417（ZipFile 目标 zip 落在源目录会自锁）、DT-2418（自证按 LF 写替换目标，CI 检出 CRLF 后失配）已入库并推送，未推送提交数 0。

## 七、本批（批 T → 1.9.10，已收口）

一句话：**判据会红，不等于它真会红**。批 R/S 把该钉的东西钉成了判据，但没一条判据被反证过——判据自己写错、阈值放宽、过滤条件改坏，跑起来照样全绿。批 T 只做这一件事：给三条判据各自的「坏输入必须红」补上。

| ID | 内容 | 出口判据 | 状态 |
| --- | --- | --- | --- |
| P-59 | `probe69` 的四类判据（`docOverX` / `overRight` / `clip` / `badFh`）内联在脚本末尾，取不到坏截面就验不了会不会红：过滤条件写松（比如 `> vw + 40`）、阈值改大、把 `badFh` 判反，跑出来一样全绿 | 判据抽成 `design/audit/lib/probe-rules.mjs` 的纯函数 `judgeNarrow(rows)`，配 `--self-test`：4 种坏 row（溢出 1px / 右越界 1px / 硬切且无 title / `fh` 有字但高度 0）各自判红、1 组好 row 0 命中；自证进 `npm run build` | 已完成（`--self-test` 6 种坏 row 各自判红且不连带、好 row 0 命中；已进 `npm run build`，26 屏真机读数与 1.9.9 一致） |
| P-60 | `probe70` 的「跟随系统 5/5」只看红不看能不能红，而且「媒体模拟真的生效了吗」也没断言——`setEmulatedMedia` 不生效时 `sysDark` 恒 false，第 2 步会红，但第 1 步的「浅色」其实是假绿 | `judgeFollow(steps, stillOpen)` 抽纯函数，判据含「每步 `data-theme` 等于期望」+「`sysDark` 与模拟值一致」+「收尾弹窗已关」；自证 5 种坏输入（第 2 步仍浅色 / 第 4 步被钉住 / 弹窗未关 / `sysDark` 不符 / 缺步）各自判红 | 已完成（5 种坏输入各自判红、好输入 0 条；机侧 checks **5 → 10 条**全绿：4 步 × 主题 + 系统媒体模拟、步数、弹窗） |
| P-61 | `onbox-check.ps1` 自己空转不会被发现：包路径写错走 `throw`（有退出码但没有结论行、没有 JSON）、段 A 读数全 `-1` 只累加几条没读数的 `fails`、段 B 抢了前台只判 `fgKept` 一列 | 抽 `Test-ExePath` / `Test-ThreeWinClose` / `Test-LaunchLine` 三个判定函数；`-Exe` 不存在从 `throw` 改为写结论 + `exit 1`；新增 `-SelfTest`：5 种坏读数（verdict=alive / exitMs=99999 / windowsAfter=2 / visibleMs=350 / fgKept=False）必须各自判红，5 种好读数 0 条 `fails` | 已完成（`-SelfTest` 绿：坏路径 2 种、段 A 坏读数 4 种、段 B 坏读数 5 种各自判红；`-Exe` 不存在改走结论 + JSON + exit 1，实测 `FAIL 1 条`） |

本批不做：不动界面（`ship` 对象数应与 1.9.9 一致）；不新增探针（现有三支够用）；不动发版流程。

**发版落地（2026-12-26 20:31）**：提交 `4d11522` → CI `51945253269` 三绿 + 预览冒烟 `51945253272` → tag `v1.9.10` → Release `51946274420` 全绿，**23 资产 / 204,738,373 B**。坑台账 DT-2427 / DT-2428 已入库（未推送 0）。
**读数**：`npm run build` 绿（新增 `probe-rules --self-test` 一道）；`npm run ship` **default=0 / skins=0**（172.4s），`[structure-check]` default **135 对象 / 171 行**、skins **147 对象 / 183 行**（与 1.9.9 完全一致，本批零像素改动）；官方 CLI `build:gpl` 303s 一次成功：portable **8,062,976 B** / `fdc4ed47630b562b17ccf0016eb969ddf9676467e02125e32b2e79a9f462d428`、msi 4,857,856 B / `799858b59cae7fda04a552c86c15e891d3b3a421d4b69224a9d4162c7ec34b94`、setup 3,160,048 B / `78b5e0b5bc26571022b99c12b58ed90abd6b543045ef69492272694addb14d46`；机侧一条命令 `onbox-check.ps1 -Round r110` **PASS**：三窗全关 `exitMs=1480 windowsAfter=0`、起包 `visibleMs=0 fgKept=True`、跟随 **10/10**、26 屏 @1054×610 五类红全 0（常驻说明 30 段 / 底栏留空 25 屏，与 1.9.9 一致）。

## 八、本批（批 U → 1.10.0，已收口）

一句话：批 T 只给探针层补了反证；`npm run build` 里还剩五道源码判据没有自证，另有一道有自证却从没在门禁里跑过。

| ID | 内容 | 出口判据 | 状态 |
| --- | --- | --- | --- |
| P-62 | 五道源码判据（`placeholder-units` / `px-readout` / `pct-readout` / `head-line` / `measure-imports`）的判定内联在行循环里，阈值与豁免正则写死在真实源码上，改坏了照样全绿 | 新建 `scripts/lib/readout-rules.mjs` 五个纯函数，各配自证：每种坏输入**只命中自己那条**（`rule` 集合长度 1）、好输入与注释反例 0 命中；`--self-test` 可单跑 | 已完成（自证 12 种坏输入各自只红自己那条、14 组好输入 0 命中；改前改后现状源码都是 69 个文件 / 0 处、check-measure-imports：PASS，逐字等价） |
| P-63 | 五个源码判据脚本都没有自证入口；`check:colors` 的自证只在 pre-push（`selftest-preview-gates.mjs`）跑、不在 `build`（开工复核结论，原判断已改） | 五个脚本改为调用规则层并各支持 `--self-test`；`npm run build` 新增 `readout-rules --self-test` 一道 | 已完成（五个脚本各自 --self-test 绿：2/3/2/3/2 种坏、2/3/4/3/2 组好；
pm run build 新增 
eadout-rules --self-test 一道并绿） |
| P-64 | 「机侧读数暴露同类残留即整批重出包」只写在 PLAN §8.3 正文里，没有进效率规则，容易被当成建议 | PLAN §三 新增第 6 条常设规则（主题内残留当场重出、主题外才登记），本批起生效 | 已完成（PLAN §三 第 6 条，批 U 起生效；本批机侧数为主题外残留 0，未触发重出） |

本批不做：不动界面（`ship` 对象数与 1.9.10 一致即为证）；不新增探针；不改发版流程。

**发版落地（1.10.0）**：提交 `3c78275` → CI `51950576883` 三绿（frontend / backend / ui-headless）+ 预览冒烟 `51950576934` 绿 → tag `v1.10.0` → Release `51951480143` 全绿（guard / ui-gate / build(windows) / build(linux) / release 全 success，macos 按默认 skipped）、**23 资产 / 204,736,006 B**。交付：分发 zip 3,955,947 B / `54c3f62e…e7aa03`（内含 portable 8,062,976 B / `cca20c4b…f84d86`，内外双 sha 一致）+ 机侧原图 194,212 B / `6a1ba988…`，上传后 GET 均 200、类型对、字节与 sha 一致。

## 九、本批（批 V → 1.10.1，已收口）

| ID | 内容 | 出口判据 | 状态 |
| --- | --- | --- | --- |
| P-65 | `selftest-preview-gates.mjs` 支持 `--only <前缀>`；`build` 接 `--only colors` | `--only colors` 只跑 colors 三条并绿；`build` 里跑通；不带参数时用例数不变 | 已完成（新文件 selftest-preview-colors.mjs 3 条绿、1.4s；进 `build` 链；selftest 全跑仍 50.6s 仅留 pre-push，selftest 里改为一条调用） |
| P-66 | `scripts/lib/gate-rules.mjs` + `preview-probe.cjs --gate` 改调用 | 11 出口 + 4 条顺序反证全绿；`--gate` 两段（default / skins）行为与改前逐字等价 | 已完成（gate-rules 16 条自证绿；--gate 两段在 1.10.1 报告上输出与改前逐字一致：[gate] 报告 … 采集 135/147 对象 页面报错 0 + [gate] 通过…） |
| P-67 | `scripts/check-selftest-coverage.mjs`：14 道门禁的自证账实核对 | 覆盖表 14 行；缺自证红 21；豁免恰 1 条且带理由；进 `build` 链 | 已完成（覆盖表 13 脚本 = 14 道门，豁免恰 1 条；自证 8 条；进 `build` 链，读数 PASS 每一道门都能指出自证在哪） |

## 十、本批（批 W → 1.10.2，已收口）

| ID | 内容 | 出口判据 | 状态 |
| --- | --- | --- | --- |
| P-68 | 修 31 处文档控制字符 + 2 处断词 | 五个文件 C0 归零，每处可对上被吃掉的字母 | 已完成（36 处替换：台账 24 / TODO 2 / PLAN 2 / 报告 2 / 发行说明 1，另补 pm→npm、ustc→rustc 两处断词；五个文件 C0 归零，逐处可对上被吃掉的字母） |
| P-69 | 新增 `check-docs-control-chars.mjs` 并进 `build` | 现状 0 处；自证 4 情形；报文件/行/码点/行摘要 | 已完成（自证 22 项绿：0x00/0x07/0x08/0x0B/0x0C/0x1B 各一处且行号对、DEL 命中、一行两处各报一条、干净 0、现状 0；全量扫 85 文件 / 8491 行 / 0 处；进 build 链） |
| P-70 | 退出码表补 21 与 1（coverage / colors）+ 三方对账 | `<!-- exit-codes -->` 15 行与代码一致；check-preview-docs 绿 | 已完成（两条 --exit-codes 就位；check-preview-docs 对账 13 → 15 条全绿；反证把 README 副本改 0 22 → 「文档写 0 22，代码是 0 21」exit 1） |
| P-71 | 批 W 发版落地 | CI 三绿 + 冒烟 + tag + Release 资产核验 + 两份交付 GET 核验 | 已完成（CI 51979953972 三绿 / 冒烟 51979953910 / tag v1.10.2 → Release 51981115412 全绿、23 资产 / 204,735,704 B；分发 zip 3,955,960 B / `6eb0ca87…078b9f` GET 200 application/zip；机侧图 u1102-transcode.png 194,151 B GET 200 image/png；坑台账 DT-2484 / DT-2485 入库、未推送 0） |
## 十一、本批（批 X：数字不再手抄，无版本变更 · 已收口）

| ID | 内容 | 出口判据 | 状态 |
| --- | --- | --- | --- |
| P-72 | `selftest-preview-gates.mjs` 的假 README 改为从 `scripts/preview-README.md` 派生 | 加退出码 key 只改真 README，自检自动跟随；坏样本改为「取真块改一个数字」仍红 1 | 已完成（`blockOf()` 抽 exit-codes / modes / overview 三块；坏样本换成 `bumpLastNumber()`；元自证 expect 64 → 66 条；全量自检 70 项通过） |
| P-73 | `preview-README.md` 叙述数字按真值重写 + 新增 `<!-- overview -->` 机器块，`check-preview-docs` 对账 | 八项读数与代码/清单/封印一致；删一条 → 1；把 23 改 22 → 1 | 已完成（overview 八项 cards=23 key-lines=44 must-lines=140 list-version=9 inputs=78 structure-default=171 structure-skins=183 hooks=14 全绿；反证删条 / 改数各红 1；正文四处旧数改真值、三处「跑才知道」的量改为指向出处） |
| P-74 | 1.10.2 首屏复查：暗色 + 窄窗两档机侧原图 | 官方 CLI 包起包 `visibleMs=0`/`fgKept=True`；两档图各一张，横向溢出与右越界 0 | 已完成（1080×680 起包 pid=189328 offscreen=True visibleMs=0 fgKept=True；两档 @1067×645 overX=0 overRight=0 clip=0，body 对比度 14.71 / 16.44；关窗 exitMs=107 残留 0） |

## 十二、本批（批 Y：便携模式 + 托盘常驻 + 现状快照 → 2.0.0 · 已收口）

| ID | 内容 | 出口判据 | 状态 |
| --- | --- | --- | --- |
| P-75 | 现状快照进 `audit-report` 顶部 `<!-- snapshot -->` 块并与 overview 同源对账 | 四项与派生源一致；改错一数 → 1；缺块 → 1 | 已完成（`check-preview-docs` 对账 `version=2.0.0 hooks=14 cards=23 inputs=78`，报告 3580→3620 行） |
| P-76 | 便携模式：标记文件存在则数据落 exe 旁 `data\` | 带标记 `data\` 就位且 %APPDATA% 侧 mtime 不变；无标记回落（反证）；分发 zip 含标记 | 已完成（2.0.0 包：`portable=true`、五个数据文件全在 `<exe>\data`、`%APPDATA%` 零写入；无标记反证落 `<identifier>`；首版漏 `geometry_path`/`chrome_path` 两条运行时路径，同批第二次出包修正） |
| P-77 | 托盘常驻：托盘图标 + 菜单 + 关闭偏好两选 | `available=true`；托盘偏好下关窗隐藏且进程存活；两条退出路径都真退出并落盘 | 已完成（`available=true`；设置页切「驻留托盘」→ 偏好写盘，关窗 `close-pass → close-to-tray` 且进程存活、窗口不可见；再启动一次窗口回来；`退出并中断` 137 ms、默认偏好关窗 135 ms 均真退出并落盘） |
| P-78 | 安装版跨 major 并存（需模板分族 + 双版本实测） | — | 已完成（**决策：不允许跨版本共存**。安装版保持单族：同一 identifier / 同一 ProductCode 覆盖升级，模板不分族、不加并存分支；依据是 P-80 实测——1.10.2 → 2.1.0 覆盖装后 3 条历史任务、窗口几何、数据根全部原位，覆盖升级不丢数据。本机 `Transmutio` 1.4.0 与 `Transmutio GPL` 1.5.9 两条旧族条目属历史遗留，下次手动清理即可，不再单独立项） |
| P-79 | 2.0.0 发版落地 | CI 三绿 + 冒烟 + tag + Release 资产核验 + 交付 GET 核验 | 已完成（CI `52024196668` frontend/ui-headless/backend 三绿 + 冒烟 `52024196666` success；tag `v2.0.0`→`40b7396`；Release `52025476768` success，6 作业过 / 2 macOS skipped，**23 资产**，非 draft；云件 portable 7,855,104 B 与本机 8,145,920 B 之差为 DP-32 既有口径，验收与交付一律用本机件） |
### 发版落地（v2.0.0）

- 提交 `40b7396`（27 文件 +498/−115）→ 首推被 `structure-check` 拦（seal 后又跑了 `npm run build`，dist 指纹变），补 `node scripts/run-parallel.mjs --structure` 后二推十四道门全绿。
- CI `52024196668` 三绿（frontend / ui-headless / backend）+ 预览冒烟 `52024196666` success。
- tag `v2.0.0`（→`40b7396`）→ Release `52025476768` 全绿（guard / ui-gate / build windows / build linux / release 过，macOS 两项 skipped），**23 资产**，非 draft。
- 交付件：分发 zip 3,995,089 B / `baaf0076…d56189504`（内含改名 exe 8,145,920 B / `eef6cde8…2ad0d4c16` + `Transmutio.portable` 9 B）+ 两档首屏原图 146,624 / 146,885 B，三者 GET 200、字节与 sha 一致。验收与交付用本机官方 CLI 件（云构建 7,855,104 B，DP-32 既有差异）。
- 收尾文档提交 `e24e41f` → CI `52027747371` 三绿；坑台账 DT-2504 / DT-2505 入库，未推送 0。

## 十三、本批（批 Z：门禁对齐 + 升级迁移 + 双包单实例 → 2.1.0 · 已收口）

一句话：2.0.0 把数据根和托盘打通了，但「从 1.10.x 升上来的人还剩什么」「托盘只有两项能不能用」「两个包同时开会不会互顶」都没测过。

| ID | 内容 | 出口判据 | 状态 |
| --- | --- | --- | --- |
| P-80 | 跨 major 升级迁移实测：1.10.2 的用户数据（历史任务 / 窗口几何 / chrome）在 2.x 下是否原位读取，还是静默重置 | 1.10.2 造 3 条历史任务 + 非默认窗口尺寸 → 覆盖安装 2.1.0 → 启动后任务列表 3 条、窗口尺寸一致、数据目录仍为 `%APPDATA%\app.transmutio.desktop.gpl`；便携档首次启动不串用该目录 | 已完成（3 条 done 全在位、1200×760 原样、数据根不变；便携档新目录首启 `data\` 新建且无历史，APPDATA 那份 2798 B / 3 条未动；测后 165 文件 / 207,853 B 逐路径还原一致。踩到 tauri msi 默认 per-machine，非管理员静默安装要 `ALLUSERS=2 MSIINSTALLPERUSER=1`，否则 Error 1925） |
| P-81 | 托盘菜单只有「显示主窗口 / 退出」，右键等于没入口 | 菜单补「新建任务」（唤起窗口 + 打开文件选择）与「打开输出目录」；判据：菜单项 4 项、两项命令接线可点、点击后窗口可见且动作生效 | 已完成（2.2.0，读数见 §十四）|
| P-82 | 完成通知（自 P-14 拆出）：任务批次完成后无任何系统提示，驻留托盘时用户不知道该回来了 | 批次跑完发一条系统通知、点击唤起窗口；设置页「任务与输出」加开关（默认关）；判据：关时零通知、开时一条且点击后窗口可见 | 已完成（2.2.0，读数见 §十四）|
| P-83 | 双包单实例边界：便携 exe 与安装版 exe 同时运行时的单实例锁是否互相顶（同 `identifier` 的互斥体可能让便携版启动即退出） | 两个包先后启动：各自独立存活、各自的 `data` 根互不写入；同名互斥体若冲突则按 exe 所在族分开命名并留判据 | 已完成（实测先证明缺陷：安装版在跑时起便携包，便携进程 `hwnd=0`、无窗口直接消失。改法：便携档不再注册 `single-instance` 插件，改按数据根派生命名互斥体 + 回环转交（`src-tauri/src/instance.rs`），安装档保持插件。复测 `design/audit/probe-z1.ps1` 7/7 绿：A1-A4 两包并存各有窗口且 `visibleMs=0`，B1-B2 同目录重复启动只留一个实例、后起进程退出，C1 两包 WM_CLOSE 均正常退出） |

| P-84 | pre-push 门集与 `npm run build` 不同步：`check-docs-control-chars` 只在 build 链里，钩子里没有——本地推送全绿、CI 直接红（本轮 `b0cfbc0` 就是这么推上去的） | 钩子补 `check-docs-control-chars`；`check-preview-gates` 或新脚本对账「build 链里的门 ⊆ pre-push 门集」，缺一道即红，并带自证（从 build 链删/加一道必须被抓到） | 已完成（钩子 14 → 28 道；`check-preview-gates.mjs` 新增 build⊆hook 对账 + 5 情形自证；README `<!-- gate-list -->` 补 14 行、overview 与报告 snapshot `hooks: 28`；快照重封。连带修 `check-selftest-coverage.mjs` 抽门名只认 `[\w.-]` 把 `lib/readout-rules.mjs` 截成目录 `lib` 导致 EISDIR，改认子目录路径） |

本批不做：P-78 安装版跨 major 并存（需定制 WiX/NSIS 模板 + 双版本同机实测，仍挂账）；不动既有 14 道门禁；不新增版本号以外的发布形态。

发版落地（2.1.0）：提交链 a5af097（批 Z 主体，21 文件）→ 46fc262（snapshot 版本对齐 + seal 重封）→ 1c5bd1f（gates 自检改用假 package.json——真 build 链十几道门对假 hook 必然全红，首推被钩子拦下）→ f4ae10d（seal 重封）。CI 52037488002 三绿（frontend / ui-headless / backend）+ 预览冒烟 52037488058 success；tag v2.1.0 → Release 52038276536 全绿（guard / ui-gate / build windows / build linux / release，2 macOS skipped），23 资产 / 205,487,777 B，非 draft。交付件用本机官方 CLI 产物：portable 8,155,648 B / 2d2348ee…31aa78、msi 4,907,008 B / 15bbca3b…d7d246、setup 3,191,282 B / 9f966ada…8b971b；分发 zip 4,000,592 B / b84b780f…2560fa（内含改名 exe 同 sha + 标记 9 B），GET 200 / application/zip / 字节与 sha 一致。坑台账：WT-740（msi per-machine 1925）、DT-2518（单实例按 identifier 互顶）、DT-2519（门禁自检用真 package.json 对假 hook + 抽门名截断子目录），save 后未推送 0，共 2487 条 DT。
## 十四、批 AA（托盘补入口 + 完成通知 → 2.2.0 · 已完成）

一句话：2.0.0 给了托盘，但托盘只有两项、任务跑完也没人叫你——驻留托盘之后等于既进不去也不知道什么时候回来。

| ID | 内容 | 出口判据 | 状态 |
| --- | --- | --- | --- |
| P-81 | 托盘菜单只有「显示主窗口 / 退出」，右键等于没入口 | 菜单补「新建任务」（唤起窗口 + 打开文件选择）与「打开输出目录」；判据：`tray_state().menuItems` 4 项、两项动作各走同一条后端接线（`run_action`）。**已验（2.2.0 便携包，探针 24 项全绿）**：`show,new-task,open-output,quit`；`new-task` 得 `windowVisible=true` / `pickerOffered=false` / 2 s 内前端 ack `picker=suppressed`；`open-output` 得真目录 `exists=true` / `opened=false`（屏幕外不拉资源管理器） | 已完成 |
| P-82 | 完成通知（自 P-14 拆出）：任务批次完成后无任何系统提示，驻留托盘时用户不知道该回来了 | 批次跑完发一条系统通知；设置页加开关（默认关）；判据落在**下发留痕** ``last-notify.txt``（系统气泡不可断言）。**已验（2.2.0 便携包）**：默认 ``enabled=false``；关时跑完记 ``skipped=disabled`` 且 ok=false；开时跑完记 ``enabled=true`` 且 ok=true、dir 为本批输出目录；收尾回 0。点击唤起未单列判据（Windows toast 点击激活同 AUMID 进程，机侧不可断言） | 已完成 |

本批不做：界面视觉改动（只加一个开关行与两项托盘菜单）；不动 2.1.0 已封的门禁；不做通知的「按任务分条」（一条批次汇总即可）。

发版落地（2.2.0）：提交链 81d95e0（主体，22 文件）→ 117e5b6（seal 重封）→ 1548011（cargo fmt + 报告重记）。CI 52044501712 三绿 + 预览冒烟 52044501733 success；tag v2.2.0 → Release 52045611981 全绿（23 资产 / 207,546,405 B，非 draft）。交付键：portable 8,379,392 B / f1434184…7bff1c、msi 5,009,408 B / 60aa2c83…94b403、setup 3,264,996 B / bd662858…0b92e16c；分发 zip 4,108,228 B / 3a5d7c56…deac36c，GET 200 核验一致。坑台账 DT-2521 入库，未推送 0（2489 条 DT）。
## 十五、批 AB（队列状态可见 → 2.3.0 · 已收口）

一句话：暂停之后界面只有底栏按钮换个字，驻留托盘时更是完全看不出队列在干什么——「为什么不动」和「跑完没有」都得点开窗口去猜。

| ID | 内容 | 出口判据 | 状态 |
| --- | --- | --- | --- |
| P-85 | 队列暂停的真身在 WebView localStorage（DT-2521 的根因：便携档与安装档共用同一份，干净 `data\` 也会被旧值卡住），且有暂停值时界面只在底栏把按钮文字换成「继续队列」，任务列表里没有任何状态 | 真身搬到数据根 `queue-paused.txt`（一行 1/0，默认 0）；暂停时任务列表顶部给一条状态（色标 + 「队列已暂停」+ 排队数 + 「继续」出口）。判据：`get_job_paused` 与文件一致、重启后仍为设定值、DOM 出现状态条、点「继续」后两侧同时归零、`localStorage` 里不再有 `queuePaused` 键 | 已完成（干净 `data\` 首跑 `paused=false`；`queue-paused.txt` 写 1 读回 true、点「继续」后回 0；`localStorage` 无 `queuePaused`；探针 25/25） |
| P-86 | 完成通知只有一条汇总文案，全成功与有失败长得一模一样，失败了几条得回窗口数 | 通知标题按结果分档（有失败标题给条数），留痕加 `total/done/failed/skipped`。判据：全成功批次标题含「完成」且 `failed=0`；含失败批次标题含「失败」且 `failed>0` | 已完成（全成功 `Transmutio · 1 个任务完成 failed=0`；坏输入跑成 `failed` 而非 `skipped`，标题 `Transmutio · 1 个任务失败`，正文 `0 完成 / 1 失败`） |
| P-87 | 托盘提示固定是 `Transmutio`，驻留时看不出队列在跑还是空 | 托盘提示随队列变化：`空闲` / `N 运行 · M 排队` / `N 失败`；`tray_state().tooltip` 可断言，且 1.5 s 内跟上状态变化 | 已完成（入队即报 `2 排队`、失败终态 `1 失败`、跑完回 `空闲`；采样从 1.5 s 收到 400 ms 并在入队/取消/重试/清理/改并发处同步刷一拍——实测 3 条图片任务 0.68 s 跑完，1.5 s 一拍的 5 次采样全落空） |
| P-88 | 暂停后「界面看得见」只在 DOM 层成立：1080 档任务列表是抽屉，`aside.tasks` 收起时状态条 `rect=0×0`（有字无像素）；且从任何非界面路径改暂停，前端不跟随（界面显示旧值） | 暂停态在两种布局下都看得见：列表收起时顶栏「队列」胶囊报「已暂停」（空心点 + 文案），点一下把列表摆出来且状态条真占位；后端改暂停要广播到界面（`queue:paused`）。判据：胶囊含「已暂停」且 `data-qpause=1`、点开后状态条 `rect>0`、探针直调 `set_job_paused` 后界面在 3 s 内跟上 | 已完成（`rect=661×40`，胶囊 `队列 已暂停`；`app.emit("queue:paused")` + 前端 `listen` 镜像；两帧机侧原图见 `_tmp-batchAB\out` 本轮取证） |

本批不做：不动列表行样式与状态色（只加一条顶部状态）；不加通知点击唤起的判据（原因同 §十四）；不动门禁与发版流程；不碰 P-78 已结案的分族问题。

## 十六、批 AC（判据自证化 + 托盘暂停出口 → 2.3.1 · 已完成）

一句话：批 AB 的三处自错都不是「忘了做」，而是判据自己不可靠——DOM 读得到字就算可见、裸属性选择器被别的元素抢走、采样比任务还慢；同一个「暂停了却不给出口」的缺口还留在托盘菜单里。

| ID | 内容 | 出口判据 | 状态 |
| --- | --- | --- | --- |
| P-89 | 探针用 `querySelector` 定位单个元素，属性撞名时它静默取第一个——判据「还在跑」，测的已经不是那东西（DT-2533） | `probe-rules.mjs` 导出 `judgeSingle(selector, hits)`：定位型选择器必须恰好命中 1 个（0 个=没找到、>1 个=被抢占）；`probe-ab.mjs` 全改 `querySelectorAll` + 计数；自证 4 组坏/好输入。**原方案已撤**：静态对账「属性名在 `src/**` 只能出现一处」跑现状 5 处全红、逐条核对全是误报（`data-pv` 是预览卡族标记、`data-mutate`/`data-zz` 是探针自造标记、`data-palette` 只在注释里），加豁免等于写例外表 | 已完成（`judgeSingle` 自证 4 组（恰好 1 / 0 个 / 2 个 / 同属性抢占）；`probe-ab` 全部改 `querySelectorAll` + 计数，机侧「暂停状态条只命中一条」`count=1`；静态门禁 `check-probe-selectors.mjs` 不可逆删除，未进任何门） |
| P-90 | 「看得见」的判定散在探针里，`rect>0` 与「DOM 有字」两条口径混用（DT-2532），下一支探针还会照抄错的那份 | `design/audit/lib/probe-rules.mjs` 导出 `judgeVisible({w,h,visible})`（宽高为 0、`checkVisibility()` 为假都算不可见）；`probe-ab.mjs` 改用它；自证：零尺寸 / 浏览器判不可见 / 好输入三组各判对 | 已完成（`judgeVisible` 自证 5 组：好读数 / 零尺寸 / 半截尺寸 / `checkVisibility()` 为假 / null 各判对；机侧胶囊与状态条两处改调它，读数 `rect=661x40 可见性=通过`） |
| P-91 | 暂停后驻留托盘时菜单里没有「继续队列」，唯一路径是打开主窗口 → 抽屉 → 点状态条（P-88 只解决了「看得见」） | 托盘菜单固定第 5 项 `resume`（「继续队列」），`enabled` 跟暂停态；`tray_state()` 增 `paused` / `resumeEnabled`；判据：暂停时 `resumeEnabled=true`、`tray_invoke resume` 后 `queue-paused.txt` 回 0、界面胶囊去掉「已暂停」、排队任务真的开始跑 | 已完成（菜单五项 `show,new-task,open-output,resume,quit`；非暂停 `resumeEnabled=false` → 暂停 `true`；`tray_invoke resume` 返 `{"requested":true,"wasPaused":true}`，文件 / 后端 / 托盘项 / 胶囊四处同时归零，排队任务随即 `status=done`；`TrayIcon` 没有 `menu()` getter，用 `static RESUME_ITEM: Mutex<Option<MenuItem>>` 持句柄） |

本批不做：不动界面像素（只加一项托盘菜单）。

**读数**：`cargo check` 0、`cargo test --lib` **227 passed / 0 failed**（与 2.3.0 同数，本批不动用例数）、`npm run build` 绿（vite 1.83s）、`check-rust-style` 绿（fmt + clippy 按 CI 口径 `--all-targets --features dev-tools`）、`npm run ship` **default=0 / skins=0**（178s，default **135 对象 / 171 行**、skins **147 对象 / 183 行**，与 2.3.0 一致，本批零像素改动）；官方 CLI `build:gpl` **一次成功**（约 5 min）：portable **8,396,800 B** / `0c94fb69eb01bc4fe5661c0936d939e511700e1b01b3721dfbf07e5ba828ccd4`、msi 5,021,696 B / `a627371d…ee63bd55`、setup 3,268,938 B / `6d8e9489…10fb25c47e`（portable 比 2.3.0 的 8,390,656 B 多 6,144 B，即托盘第五项）；起包 `pid=10684 hwnd=2893078 offscreen=True visibleMs=0 visibleSamples=0 fgKept=True`；机侧探针 `probe-ab.mjs` **33/33 全绿**（25 → 33，D 组新增 8 条托盘判据）；两帧机侧原图 `ac-1-paused-queued.png`（120,011 B，状态条「队列已暂停 · 1 排队」+ 行「排队」+ 底栏「继续队列」）/ `ac-2-resumed-done.png`（112,695 B，托盘 resume 后状态条消失、行「完成」、底栏回「暂停队列」）。

### 发版落地（v2.3.1）

- 提交 `0e51b71`（16 文件 +392/−55）→ 前台推送二十八道门全过（含引导页 201 PASS / 0 FAIL、`[seal] 通过（全量）`）→ CI `52066818743` 三绿（frontend / ui-headless / backend / 6m24s）+ 预览冒烟 `52066818759` success。
- 三绿后打 tag `v2.3.1`（→`0e51b71`）→ Release 工作流 `52067879344` **整条 success**（guard / ui-gate / build linux / build windows / release 全过，macOS 两项按规则 skipped），**23 资产 / 207,676,722 B**，`draft=False prerelease=False`、`publishedAt=2026-12-27T06:36:38Z`。
- 验收与交付用本机官方 CLI 产物（CI 云构建件为 DP-32 既有差异，不作验收件）：portable 8,396,800 B / `0c94fb69eb01bc4fe5661c0936d939e511700e1b01b3721dfbf07e5ba828ccd4`、msi 5,021,696 B / `a627371d…ee63bd55`、setup 3,268,938 B / `6d8e9489…10fb25c47e`。
- 交付件：分发 zip `Transmutio-GPL-2.3.1-portable-win-x64.zip` 4,118,367 B / `44c6f95a…fa25bd`（内含改名 `Transmutio-2.3.1-gpl-portable.exe` 同 sha + `Transmutio.portable` 9 B）+ 两帧机侧原图 120,011 / 112,695 B，三者 GET 200、`application/zip` / `image/png`、字节与 sha 一致。
- 坑台账 DT-2538（CDP `page.evaluate` 只带一个参数）/ DT-2539（取证脚本的动作顺序本身是判据）/ DT-2540（`TrayIcon` 没有 `menu()` getter）已入库并推送，未推送 0、共 2509 条 DT（首条原报 2537，跨机合并顺延为 2540）。
- 清理：`dist-artifacts\gpl\data\` 测试数据根（20 文件 / 22,438 B）、`_tmp-batchAC\`、两份 log 全部不可逆删除。

挂账（本批不开工，等下一批认领）：

| ID | 内容 | 出口判据 | 状态 |
| --- | --- | --- | --- |
| P-92 | `probe-ab.mjs` 只在批 AB 那一次跑过，之后每版没人跑 | 把 `probe-ab` 接进 `design/audit/onbox-check.ps1` 段 C（复用段 B 已起的包），`-Round` 汇总里带上它的 25 条 | 已完成（批 AD §十七收口，读数见下表同名行） |
| P-93 | 通知分档只有「全成功 / 有失败」，自动重试成功的批次与真失败长得一样 | 第三档：本批有 `skipped`/重试记录时标题另给一档；判据落在 `last-notify.txt` 的 `title/skippedCount` | 已完成（批 AD §十七收口，读数见下表同名行） |

## 十七、批 AD（体检收口 + 通知第三档 → 2.3.2 · 已完成）

一句话：批 AC 把 `probe-ab` 修到 33 条全绿，但它只在那一轮手工跑过；`onbox-check` 一条命令跑完的三段里也没有它——判据不进门就等于没写。同一处还有第二道缝：自动重试后成功的批次与从没失败过的批次，通知长得一模一样。

| ID | 内容 | 出口判据 | 状态 |
| --- | --- | --- | --- |
| P-92 | `probe-ab.mjs` 只在批 AB / 批 AC 那两次手工跑过，之后每版没人跑；它也不给 JSON、不进退出码，体检脚本想接也接不住 | `probe-ab` 支持 `--json <路径>`（`{ checks: [...], total, failed, pass }`）与退出码（有红即 1），末尾打一行 `[probe-ab] N 条 · 失败 M`；`onbox-check.ps1` 新增**段 C**（另起实例，因第一条判据要求干净数据根）：`checks.queueProbe = { exit, total, failed }`，四样任一红进 `fails`；`-SelfTest` 增 `Test-QueueProbe` 五种坏读数（exit≠0 / total 少 / failed>0 / 缺 json / 没读数）各自判红 | 已完成 |
| P-93 | 通知只有「全成功 / 有失败」两档：自动重试过的任务最终是 done，与一次跑通的批次长得一样；跳过（`conflict=skip` 撞名）只在正文里带一句，标题看不出来 | `BatchStats` 增 `retried`（本批 `done` 且 `attempts > 1` 的行数）；`compose` 三档：有失败优先报失败；无失败但有 `skipped` / `retried` 时标题另给一档并写清是哪个；留痕带 `retriedCount`；单测三条（三档各一 + 失败优先），机侧探针断言「全成功仍第一档」「跳过批标题含跳过」「`skippedCount>0`」 | 已完成 |

**落地读数**：门禁 `cargo check` 0、`cargo test --lib` **228 passed / 0 failed**（227 → 228）、`npm run build` 绿（2.35 s）、`check-rust-style` 绿、`npm run ship` **default=0 / skins=0**（167.2 s，135/171 与 147/183，零像素改动）。官方 CLI `build:gpl` 一次成功（tauri build 275 s）：portable **8,397,824 B** / `96433968…89add5`、msi 5,021,696 B / `c604032c…91d05`、setup 3,269,485 B / `84758835…dccd5`。机侧一条命令 `onbox-check.ps1 -Round r75` **三段全绿**：段 A `exitMs=1353 windowsAfter=0`、段 B `pid=38172 visibleMs=0 fgKept=True` + 26 屏 `@1054x610` 横向溢出 0 / 右越界 0 / 硬切 0、段 C `pid=71976` `[probe-ab] PASS 37 条 · 失败 0`（`exit=0 total=37 failed=0`）；第三档实测标题 `Transmutio · 1 个完成 · 1 跳过`、正文 `任务已全部结束，1 已跳过`、`retriedCount=0`（探针 33 → 37 条）。本轮两处自错：`Split-Path -LiteralPath $Exe -Parent` 参数集冲突（改 `[IO.Path]::GetDirectoryName`）；「数据根是否预存在」记在段 C 开头会被段 B 自己写脏，改到体检开头记、段 B finally 清、段 C 起包前仍存在即判 fail。

本批不做（保持原口径）：不动界面像素（只改通知标题与体检脚本）；不给通知加点击行为；不把 `probe69` / `probe70` 从段 B 里拆出来。
### 发版落地（v2.3.2）

- 提交 `3b22fc7`（16 文件 +392/−37）→ 前台推送二十八道门全过（`[seal]` 全量、两段 `[gate]` 0/0、`[structure-check]` 135/171 与 147/183、`[rust-style]`、`[decisions]`、引导页 201 PASS / 0 FAIL、`[docs-chars]` 92 文件 / 9242 行 / 0 处）。
- CI `52090628326` 三绿（frontend / ui-headless / backend）+ 预览冒烟 `52090628416` success。
- 三绿后打 tag `v2.3.2`（→`3b22fc7`）→ Release 工作流 `52091569529` **整条 success**（guard / ui-gate / build linux / build windows / release 全过，macOS 两项按规则 skipped），**23 资产 / 207,682,591 B**，`draft=False prerelease=False`、`publishedAt=2026-12-27T10:16:57Z`。
- 交付件：分发 zip `Transmutio-GPL-2.3.2-portable-win-x64.zip` 4,119,061 B / `f5bbd717…3871f3`（内含改名 `Transmutio-2.3.2-gpl-portable.exe` 8,397,824 B / `96433968…89add5` + `Transmutio.portable` 9 B），GET 200、`application/zip`、字节与 sha 一致。
- 坑台账：`DT-2555`（`Split-Path` 的 `-LiteralPath` 与 `-Parent` 不能同用）、`DT-2556`（干净前置的采样点写在被测段开头，同轮前段已把现场写脏），`save.ps1` 提交 `9a1702a`、未推送 0、共 2526 条。
## 十八、批 AE（通知核对出口 + 条数单一真源 → 2.3.3 · 已完成）

一句话：2.3.2 把通知做成三档，可用户在界面里仍只看得到一个开关——「上次到底通知了什么、是不是被系统拦了」只有探针知道；同一批留下的第二个尾巴是「37 条」写在探针和体检两处，加一条判据忘改一处就红错或绿假。

| ID | 内容 | 出口判据 | 状态 |
| --- | --- | --- | --- |
| P-94 | 设置-任务与输出页「跑完发系统通知」下面一行只读事实行（`.kv` 键 + 值），数据只取后端 `notify_state().trace`（`last-notify.txt` 同一份） | 实测两行：开 → `最近一次通知 ｜ 12-27 19:16 已发送：Transmutio · 1 个任务完成`；关 → `最近一次通知 ｜ 通知已关闭（上次 12-27 19:16 未发送）`；探针 4 条全绿、引导页 UI 201/0；同轮修掉弹窗常驻挂载「只在启动时读一次」的过期值，并把 `.note` 误用改成事实行形态 | 已完成 |
| P-95 | 探针条数单一真源：`EXPECTED_CHECKS=41` 在探针顶部声明，JSON 带 `expect`，体检读它比对 | `-SelfTest` 段 C 从 5 种坏读数扩到 6 种（新增「JSON 没带 expect」）全红；体检实跑 `[probe-ab] PASS 41 条 · 失败 0` | 已完成 |

本批不做：不给通知加点击行为（插件不给点击回调）；不做「测试通知」按钮（会把系统通知权限状态卷进来）；不改通知三档文案。

## 十九、批 AF（托盘可用性进入设置页 + 通知「未跑过」档机侧判据 → 2.3.4）

一句话：`tray_state().available` 后端一直是真值，但前端零消费——托盘没建起来时「关闭窗口时」照样能选「驻留托盘」，用户关窗后窗口消失、托盘没有图标，只能再双击 exe 找回；另一方面通知四档里「还没有跑完过整批任务」这一档只有代码读证，机侧没有任何一条判据能证明它在真包上成立。

| ID | 内容 | 出口判据 | 状态 |
| --- | --- | --- | --- |
| P-96 | 设置-任务与输出「关闭窗口时」读 `tray_state().available`：托盘不可用时「驻留托盘」`disabled` 并给一行事实说明（`.kv`「托盘图标 ｜ 托盘没能建起来，只能退出应用」）；判定收进纯函数 `trayOption(available)`，未知（还没读到/读失败）按可用处理不锁功能 | 纯函数三档单测 3 passed；机侧 r79 实测 `available=true opts=1 disabled=false notes=0`（可用态两个方向都绿）；同轮补全 `TrayState` 接口到后端真实字段 | 已完成 |
| P-97 | 通知「还没有跑完过整批任务」档的机侧判据：`onbox-check.ps1` 新增段 D（独立干净数据根实例，`probe-notify-empty.mjs` 4 条）；段 C 探针同时加「驻留托盘跟后端真值一致」一条（41 → 42） | 段 D 绿：`trace=null` → `通知已关闭` → 开开关 → `还没有跑完过整批任务` → 关回 `通知已关闭`；`[probe-notify-empty] PASS 4 条`；整跑 `PASS 队列状态 42 条 / 通知空档 4 条`、`visibleMs=0 fgKept=True` | 已完成 |

本批不做：不伪造「发送失败」档（要往 `last-notify.txt` 写假 trace，属于造假读数，按 22.3 口径留给 Rust 单测）；不改通知三档文案；不动托盘菜单项。

发版落地：版本 2.3.4（代码提交 `4950f1e`，tag `v2.3.4`）｜CI 双绿（CI 6m13s / 预览冒烟 1m23s）｜Release 已发布、23 资产（含 `.sig` 与 `SHA256SUMS`、`latest*.json`；macOS 按 `BUILD_MACOS` 未投递，与 2.3.3 同口径）｜官方 CLI 包：portable 8,401,920 B / `fd901acc…ee8c6b`、msi 5,021,696 B / `fb6e8a6e…e26a78`、setup 3,270,014 B / `911dfac7…28ff485`｜分发 zip `Transmutio-GPL-2.3.4-portable-win-x64.zip` 4,119,382 B / `a06d78e4…a7770a`，GET 200 `application/zip`、字节与 sha 与本地一致｜台账：DT-2570（同族扫描窄口径出假 0）、DT-2571（探针按目标文案倒推现场）。

## 二十、批 AG（实测四条：启动闪窗 / 调窗合并 / 拖入慢且只出计数 / 入队慢 → 2.3.5）

一句话：2.3.4 交用户实测，一次报回四条。拖入与入队两条已在隔离实例（安装档副本 + 独立数据根）定量：166 张 jpg 从命令行带入到列表出现 19.0 s（每张 ffprobe 137 ms 串行），入队时后端再逐条探一遍，再约 20 s；另两条（调窗重叠、启动闪窗）机侧未复现，等用户补一句现场。

| ID | 内容 | 出口判据 | 状态 |
| --- | --- | --- | --- |
| P-98 | 添加文件慢：`probe_files` 逐张串行 ffprobe（实测 137 ms/张）、`expand_dirs` 用 `Vec::contains` 查重（O(n²)）、前端 `addPaths` 全量回完才提交 | 166 张 jpg 带入到列表出现 ≤ 4.8 s（原 19.0 s 的 1/4）；去重与并行结果顺序单测覆盖 | 已完成 |
| P-99 | 入队慢：`jobs::enqueue` 对每个 spec 再跑一遍 `probe_media`（前端刚探过） | 166 张入队阶段不重复探测（命中缓存或并入上一步结果）；入队后任务列表字段与添加时一致 | 已完成 |
| P-100 | 调窗宽时「文件列表」与「设置页」合并（用户口径，未指明方法）：隔离实例在图片批量转换编辑态量 1080–2560 共 15 档，`.wb-main` 与 `.inspector` 无重叠、主区横向溢出 0；其他方法与队列相位待复现 | 用户指明方法与宽度档 → 量到重叠；修好后同档重叠读数 0 | 挂账（2.3.5 用户确认未再复现；补查触发：指明方法名+窗口宽度档） |
| P-101 | 启动闪一下命令窗口：隔离实例两次启动期监视（便携档、安装档副本）均无控制台类窗口与子进程；全仓运行期 spawn 均带 `CREATE_NO_WINDOW`，仅 `updater.rs` 更新安装三处（msiexec / NSIS setup / AppImage）没有 | 用户指明是哪次启动（冷启动 / 更新安装后自动拉起）；补 flag 后同路径监视 0 个控制台窗口 | 挂账（2.3.5 用户确认未再复现；补查触发：指明冷启动还是更新后拉起） |

本批不做：不改队列相位列宽公式；不动托盘与通知；不给列表加虚拟滚动（166 行实测滚动容器 419 px 正常）。

**落地读数（2.3.5）**：代码改动——`probe.rs` 新增 `probe_media_cached`（键 = 路径 + 大小 + mtime，带错不入缓存）、`probe_media_many`（8 路并发、顺序对齐入参）、`probe_image_local`（jpg/png/webp/bmp/tif 本地读头，gif/avif/heic 与读头失败回落 ffprobe）；`lib.rs` `probe_files` 改走整批、`expand_dirs` 查重换哈希集合；`jobs.rs` 入队四处探测换缓存版；`shared.tsx` `addPaths` 每 24 张探测一批、提交一批。门禁：`cargo test --lib` **231 passed / 0 failed**（228 → 231）、`check-rust-style` 绿（fmt 1.3 s / clippy 25.0 s）、`npm run build` 绿、`npm run ship` default=0 / skins=0（169.9 s，135/171 与 147/183，零像素改动）。实测（2.3.5 官方 CLI 便携包，166 张 jpg / 225.0 MB，命令行带入）：2.3.4 基线 5.40 → 24.42 s（**19.0 s**），2.3.5 面板就绪 7.43 → 首行 7.83（0.40 s）→ 166 行 8.12（**0.69 s**）；入队 166 个任务 **1.42 s**（原约 20 s）；缓存命中 24 张 7 ms、48 张 10 ms；中间版本（只并发、未读头）实测 24 张 1.95 s 仅 1.7 倍速、纯 PowerShell 8 并发 ffprobe 735 ms vs 串行 843 ms——故图片必须走本地读头；`visibleMs=0`、`fgKept=True`。出包：官方 CLI `build:gpl`（tauri build 231 s）portable 8,417,792 B / `945c7261…bcc0900c3`、msi 5,029,888 B / `97a82d82…0103bd43`、setup 3,276,285 B / `cdcd9e46…bfaa47640`。

**发版落地（2.3.5）**：提交 `fb9cd06`（批 AG 主体，16 文件 +310/−47）→ 首跑 CI `53016061740` 失败在新增单测 `many_keeps_input_order_when_paths_are_missing`（路径写死 `Z:\…` 反斜杠，Linux runner 上 `file_name` 取到整串），补提交 `b6d3471`（改用 `PathBuf::join` 拼路径）→ CI `53017297458` 三绿（frontend / ui-headless / backend）+ 预览冒烟 `53016061788` success；三绿后打 tag `v2.3.5`（→`b6d3471`）→ Release 流水线 `53018369077` **整条 success**（guard / ui-gate / build ubuntu-22.04 / build windows-latest / release 全 success，build-macos 与 attach-macos 按规则 skipped），`gh release view v2.3.5` 得 `draft=False prerelease=False`、**23 资产 / 207,789,329 B**｜验收与交付用本机官方 CLI 产物（portable 8,417,792 B / `945c7261…bcc0900c3`、msi 5,029,888 B / `97a82d82…0103bd43`、setup 3,276,285 B / `cdcd9e46…bfaa47640`）｜分发 zip `Transmutio-GPL-2.3.5-portable-win-x64.zip` 4,129,371 B / `d24c3831…cc1fd1c7`（内含改名 `Transmutio-2.3.5-gpl-portable.exe` 同 sha + `Transmutio.portable` 9 B），上传 `https://aka.doubaocdn.com/s/HVW9bEB3Ka` 并 GET 核验 200 + 4,129,371 B + `application/zip` + sha 一致｜台账：DT-2859（限并发不提速、入队二次探测）、DT-2860（单测反斜杠路径本机绿 CI 红），`save.ps1` 后未推送 0、共 2832 条｜P-100 / P-101 仍待开工，等用户补现场。

## 三十、批 AH（格式去向浅底单行表重做 → 2.3.6）

| ID | 内容 | 出口判据 | 状态 |
| --- | --- | --- | --- |
| P-102 | 文件列表非空但全部 `error` 时，主区既无预览卡也无 EmptyHint（空白只剩顶上行数），`ImagePanel.tsx` 预览分支与回退条件之间的缝隙 | 构造全部 `error` 的清单，主区显示 EmptyHint 回退提示且不留空白；机侧探针断言非空文本且高度 > 0；单独一批出包 | 已完成（2.3.8，读数见第三十一节落地段） |
| P-103 | 图片批量转换「格式去向」黑底三行列表观感差：逐行重复「JPG → JPG · 格式没变 / 无 alpha 通道」、虚线「同格式重编码」胶囊、左下问号压行、浅底告警近白字看不清 | 定稿设计 `design/format-plan.html` 用户确认；改 `FormatPlan.tsx` 为浅底单行表（保留 `.fp-rows .fp-row` 钩子，不影响共用 `.fp-*` 的 Avif/EXIF 黑底卡），卡头问号旁置、整批合计一次、同格式行变化列留空、丢透明仅涉行标注；preview-probe 两段基线与 ship 全绿；官方 2.3.6 包机侧断言 `probe59` 行数与首 `N 张` 一致、表头与行格 x 对齐、窄窗零横滚 | 已完成（2.3.6，读数见下方落地段） |
| P-104 | 便携包在全新解压目录首次启动时，`instance::serve` 写 `instance.json` 早于数据根目录创建（`lib.rs` setup 内 `serve` 先于 `window_chrome` 建目录），握手文件写失败后无补写；首启会话内第二实例 `forward` 读不到 `instance.json` 静默退出，双击/拖给 exe 的文件全部丢失（既有缺陷，2.3.5 及更早便携档同病） | `serve` 写握手文件前先 `create_dir_all` 数据根（或写失败重试补写）；全新目录首启实测 `instance.json` 立即生成且 pid 与首实例一致，`probe59` 首启即 PASS（不依赖二次启动）；单独一批出包 | 已完成（2.3.7，读数见下方落地段） |


**落地读数（2.3.6）**：代码改动——`FormatPlan.tsx` 重做为浅底单行表（保留 `imageExt` 导出与 `.fp-rows > .fp-row` 钩子），`ImagePanel.tsx` convert 分支 wrapper 改 `wb-stage fp-stage`，`styles.css` 在原 `.fp-*` 之后插入定稿 `fp-plan` 块并追加 `@media (max-width: 1180px)` 窄窗紧凑轨道（老 `.fp-*` 零改动），`preview-probe.cjs` conv 采集改读新卡（`must` 仍 140、keyLines 仍 44，44 keyLines / 140 must 快照不变），`design/format-plan.html` 定稿入库。门禁：`npm run build` 绿、`npm run ship` default=0 / skins=0（167.3 s，结构真值不变 default 135/171、skins 147/183；两段基线各只更新 `转换 *` 75 处，其余卡零漂移）、`preview-seal --write` 与 `check-preview-docs` 绿（快照 version=2.3.6）。出包：官方 `build:gpl`（tauri build 221 s）portable 8,417,792 B / `5e4ba8cf…a2017b0`、msi 5,029,888 B / `5e588430…f8fa724e`、setup 3,276,513 B / `0f289015…628b38a0`（首包窄窗 5 列把 `minmax(0,1fr)` 压成 0px 被机侧原图抓回，补窄窗规则后重新出包，上列 sha 为最终包）。机侧（最终官方便携包逐字节副本，`visibleMs=0`、`fgKept=True`、`screenX=-7994`）：S1 90 行与首 `90 张` 一致、`why` 90/90 空、首列宽 427 px、对齐 0、零横滚，点移除 90→89；混批 15 张 10 个丢透明全在 PNG 行；WebP+最长边 800 5 列 1440 首列宽 328 px / 1024 窄窗 108 px、窄窗 4 列首列宽 144 px（修复前窄窗 5 列首列宽被压成 0、表头叠字、横向溢出 56 px），对齐误差均 0、表内与主区横滚均 0；HIG BMP 双警告 2 条、行高 40 px、告警对比度 HIG 19.33:1 / brand 14.43:1；`probe59` 在数据根目录已存在时非空起点 90→91 与空清单起点 0→1 均 PASS 4/4。新查出既有缺陷 P-104（全新解压首启 `instance.json` 写在 `data` 目录创建前导致缺失，首启会话内第二实例转交静默丢文件，二次启动恢复）：首启实测 `data` 目录存在、`instance.json` 缺失、第二实例退出后行数 0→0，二次启动后 `instance.json` pid 与首实例一致——已按不合批登记 P-104 单独一批修。

- 2027-01-01 批 AH 发版落地（2.3.6）：主体 commit `2484cf0`（28 道 pre-push 门禁全绿）；CI run 53059047867 success、预览冒烟（干净克隆）run 53059047957 success；tag `v2.3.6` → Release 工作流 run 53059951149 success，Release `draft=False prerelease=False` 共 23 个资产：https://github.com/yunyu697/transmutio/releases/tag/v2.3.6 ；官方便携分发 zip `Transmutio-GPL-2.3.6-portable-win-x64.zip`（4,130,232 B，外 zip sha256 `17fd6678a6233bbfac925cb5ff1cb63640b1fca4035dd57d491617c902601a48`、内 `Transmutio-2.3.6-gpl-portable.exe` sha256 `5e4ba8cf85489d80b848449a885b64a1db91651fc163313f2e1454dd0a2017b0`）上传链接 https://aka.doubaocdn.com/s/F5UwPOK84v 已 GET 核验（200 / `application/zip` / 字节与 sha 全等 / 内 sha 与官方便携包一致）；机侧 6 张最终包原图均已上传并 GET 200 / `image/png` / sha 一致交付；坑台账 DT-2861（P-104 首启握手文件缺目录）、DT-2862（grid 首列压 0 bbox 对齐盲区）已写入真身并 `save.ps1` 推送（commit `b9358a7`，未推送提交数 0）。后续批次顺序：P-102 与 P-104 均待开工（单列未合批）。

**落地读数（2.3.7，P-104）**：代码改动——`instance.rs` 的 `serve` 绑端口后先 `create_dir_all(&data_root)` 再写 `instance.json`（建目录失败或写文件失败都直接 `return` 不起半截回环服务）；新增 `FORWARD_RETRY_BUDGET = 5s` 与 `forward_with_retry`（100 ms 步进重试 `forward` 至预算耗尽）；`lib.rs` 抢锁未抢到分支改为 `forward_with_retry` 成功才 `return`，失败则 `eprintln` 后继续走建窗，`open_paths` 由首帧 `take_open_paths` 接住入列，且不启动 `serve`；新增 3 条真回环单测（`serve_writes_hello_in_brand_new_nested_root`、`forward_with_retry_waits_for_slow_start`、`unwritable_root_fails_cleanly_for_fallback`）。门禁：`cargo test --lib` **234 passed / 0 failed**（231 → 234，其中 `instance::` 6 条全过）、`check-rust-style` 绿（fmt + clippy CI 口径）、`npm run build` 绿、`npm run ship` default=0 / skins=0（164.6 s，135/171 与 147/183 不变零漂移）、`check-preview-docs` 绿（快照 version=2.3.7）、`check-version --tag v2.3.7` 通过、`preview-seal --write` 与全量校验绿。出包：官方 CLI `build:gpl`（tauri build 234 s，release 编译 3m19s）portable 8,418,304 B / `cee8592239440289bbfa406db74251e9030c239492c260bcdd9cea3ea0c39a2d`、msi 5,029,888 B / `d5e9ac814708f086211ad4da5cba8c442c518c9d9d7f71c0035aa4db7c930369`、setup 3,277,597 B / `91c089f95cd9d68b9b3ea6fd5ffe99e7421e2357303e5faa474f087cbce7ef98`。机侧（官方便携包逐字节副本，全新目录无 `data`，`visibleMs=0`、`fgKept=True`、`screenX=-7994`）：首启后 `data\instance.json` 立即存在，内容 `{"pid":183388,"port":49678}` 与运行进程 pid 一致；**同一首启会话内**跑官方 `design/audit/probe59-single.mjs`（绝对路径 `--file`，1×1 PNG）PASS 4/4：起点 0 行、B1 无参第二实例退出后进程 1 / 页 1、B2 带文件第二实例退出后清单 **0→1 行、合计 1 张**、B3 screenX 保持 -7994、B4 全程 1 页（2.3.6 包同场景为 0→0 丢文件）。提交：`12896b7`（代码+版本 2.3.7）+ `8290f4e`（预览封印）。

- 2027-01-01 批 AI 发版落地（2.3.7）：主体 commit `12896b7`（后端 P-104）+ `8290f4e`（预览封印）+ `ba0364f`（发版文档，28 道 pre-push 门禁全绿）；CI run 53072975190 success（`ba0364f`）、预览冒烟（干净克隆）run 53068960190 success（`8290f4e`）；tag `v2.3.7` → Release 工作流 run 53073851269 success，Release `draft=False assets=23` https://github.com/yunyu697/transmutio/releases/tag/v2.3.7 ；官方便携分发包 `Transmutio-GPL-2.3.7-portable-win-x64.zip`（4,130,588 B，外 sha256 `4e7f1c4fc41aae0794b558f424999de6ca912ad41d0b033aa98d152af2abde46`，内 `Transmutio-2.3.7-gpl-portable.exe` 8,418,304 B sha256 `cee8592239440289bbfa406db74251e9030c239492c260bcdd9cea3ea0c39a2d` 与官方 portable 一致，另含 9 B `Transmutio.portable`）上传 https://aka.doubaocdn.com/s/8HBVVnS18h 已 GET 核验（200、application/zip、字节与 sha 全等、解包 exe sha 全等）并交付。
## 三十一、批 AJ（全 error 清单主区回退 → 2.3.8）

| ID | 内容 | 出口判据 | 状态 |
| --- | --- | --- | --- |
| P-105 | 音频面板（`AudioPanel.tsx` 主方法 / `AudioMergePanel` / `AudioTrimPanel`）在清单非空且全为读不出来的文件（`usable.length === 0`）时，主区落到 `EmptyHint` 的空态那句「把文件拖进窗口，或点右下「加入文件」」——文件已在清单里却叫用户再拖一次（有提示、不空白，属 P-102 同族文案失准；代码判据：`AudioPanel.tsx` 主方法 `stageSpec || volumePreview || (editing && usable.length) ? null : EmptyHint`，`usable` 过滤 `!file.error`）。实机复核：0 字节 / 乱码音频被判 `kind=other` 跳过、不进清单；可达现场为 44 字节空壳 WAV（`kind=audio` 无 error 无时长）→ 主方法 `usable=0`，只改 `AudioPanel.tsx` 主方法 | 构造全 error 音频清单（0 字节 mp3 等），主区文案换成「清单里的文件都读不出来…」式回退并指回真实出口；机侧探针断言文案与可见性；单独一批出包 | 已完成（2.3.9，读数见第三十二节落地段） |

**落地读数（2.3.8，P-102）**：代码改动——`EmptyHint.tsx` 新增 `UNUSABLE_TEXT = "清单里的文件都读不出来：右键清空后重新加入"`；`ImagePanel.tsx` 新增 `imageUsable`（当前方法下可用图数组）与 `allUnusable = files.length > 0 && imageUsable.length === 0`，主区分支改成「`stagedPreview` 时预览卡 → `allUnusable` 时 EmptyHint + UNUSABLE_TEXT（问号解释 0 字节/读不出画幅、这些条目不画在清单里、右键「清空清单」是出口）→ 无文件时空态 EMPTY_TEXT → 有可用图但非编辑态（队列相）维持空白」，空态/编辑态/队列态原有行为零改动。门禁：`tsc --noEmit` 绿、`npm run build` 绿、`npm run test:list` 37 passed / 0 failed、`npm run ship` default=0 / skins=0（165.2 s，135/171 与 147/183 零漂移）、`check-preview-docs` 绿（快照 version=2.3.8 hooks=28 cards=23 inputs=79）、`check-version --tag v2.3.8` 通过、`preview-seal` 重盖（head `d61523c`）。出包：官方 `build:gpl`（tauri build 233 s）portable 8,418,304 B / `9281636c0069fec55ae657cc2960b6e0f22cc93c464f3a61b1854d632ea7421e`、msi 5,029,888 B / `a70945c4cdd23b3d6396fa42a5eeae43ee14a08b2a8c5654fd2311958ee8e3b7`、setup 3,277,903 B / `7af6a992817933ecb2eeaaae46344d5693ae5d2c6a2339b2a70d0ac5abc26d1a`。机侧探针 `design/audit/probe102-all-error.mjs`（官方便携包逐字节副本 `928163…7421e`）：加入前空态那句 → 拖入 0 字节 PNG + 16 字节非图片 PNG → 图片六方法（转换/压缩/缩放/裁剪/水印/转 GIF）逐个 **PASS 6/6**：`tips=1`、`333x18`、`stages=0`、文案「清单里的文件都读不出来：右键清空后重新加入」、右键「清空清单」后可回到空态；窗口屏幕外 `visibleMs=0 fgKept=True`。会红反证：同探针对 2.3.7 旧包跑图片批量转换全红（`tips=0`、`0x0`、无问号，底栏只有「共 2 张」）。扩展核查：视频面板有文件即铺 FileTable、拼图/EXIF/AVIF 有文件即铺各自预览卡（均非空白）；音频三处全 error 时显示空态那句属同族文案失准，新登记 P-105 待开工，不并入本批。提交：`d61523c`（代码+版本 2.3.8）+ `4ed3ea9`（预览封印）+ 探针修正提交。

- 2027-01-01 批 AJ 发版落地（2.3.8）：代码 commit `d61523c`（P-102）+ `4ed3ea9`（预览封印）+ `26e5f2f`（探针修正）+ `eda4083`（发版文档）+ `67e8abb`（Cargo.lock 2.3.8，28 道 pre-push 门禁全绿）；CI run 53084815806 success、预览冒烟（干净克隆）run 53084815855 success（均 `67e8abb`）；tag `v2.3.8` → Release 工作流 run 53085511591 success，Release `draft=False assets=23` https://github.com/yunyu697/transmutio/releases/tag/v2.3.8 ；官方便携分发 zip `Transmutio-GPL-2.3.8-portable-win-x64.zip`（4,130,771 B，外 sha256 `c1b843c7bed4fdddbd72390b1aae994bc211f55b9744570d17bd428cbf62e986`，内 `Transmutio-2.3.8-gpl-portable.exe` 8,418,304 B sha256 `9281636c0069fec55ae657cc2960b6e0f22cc93c464f3a61b1854d632ea7421e` 与官方 portable 一致，另含 9 B `Transmutio.portable`）上传 https://aka.doubaocdn.com/s/lLNmVuGsvQ 已 GET 核验（200、application/zip、4,130,771 B 与 sha 全等、解包 exe sha 全等）；机侧原图 1440×900 浅色（图片批量转换全 error 回退态）`p102-light.png` 174,006 B sha256 `ae22380538bc7024a6207dcc8a478edb762e3f6e6b26589439afda52c3eb25d8` 上传 https://aka.doubaocdn.com/s/9LL9OpNfiw 已 GET 核验（200、image/png、字节与 sha 全等）并交付。

## 三十二、批 AK（音频主区读不出时长回退 → 2.3.9）

| ID | 内容 | 出口判据 | 状态 |
| --- | --- | --- | --- |
| P-106 | `video-mux` 的 `MuxPanel` 同时持有 `useMediaFiles("video")` 与 `useMediaFiles("audio")`，两处都向同一 `files` 槽登记 provider，后挂载的音频覆盖视频；主区右键菜单的「清空清单」与条数只作用在音频清单上，加错的视频没有移除入口；同根冲突：窗口级拖放路由无列表命中时只投最早注册的 video 控制器，音频拖入被判「不受支持」跳过、进不了音频清单 | 主区右键菜单计数与清空覆盖视频 + 音频两张清单（或给视频行提供可见移除入口）；机侧探针断言加视频后右键可清空且计数一致；拖入的音频进音频清单；单独一批出包 | 已完成（2.3.10，读数见第三十三节） |

**落地读数（2.3.9，P-105）**：代码改动——`AudioPanel.tsx` 主方法新增 `allUnusable = files.length > 0 && usable.length === 0`，兜底 `EmptyHint` 文案改 `allUnusable ? UNUSABLE_TEXT : EMPTY_TEXT`，问号写清读不出时长（空壳音频或 0 字节）排不了「原长 → 变速后」与电平尺、不画在清单里、从主区右键菜单「清空清单」清掉后再加入；`AudioMergePanel` / `AudioTrimPanel` 与 `CompositePanels` 视频合并 / 视频转 GIF 的同族兜底经查不可达（0 字节 / 乱码媒体在添加阶段判 `kind=other` 被前端过滤跳过，只出跳过告警），不改。门禁：`tsc --noEmit` 绿、`npm run build` 绿、`npm run test:list` 37 passed / 0 failed、`npm run ship` default=0 / skins=0（166.1 s，135/171 与 147/183 零漂移）、`check-preview-docs` 绿（快照 version=2.3.9 hooks=28 cards=23 inputs=79）、`check-version --tag v2.3.9` 通过、`preview-seal` 重盖（head `6cbfedf`）。出包：官方 `build:gpl`（tauri build 208 s）portable 8,418,304 B / `ea6b3f3c50864adfaad3f9803979e8a914a7621367a962b46f52a340a3e89fd2`、msi 5,029,888 B / `b224ac902488265de5f59aaddbf95e9e894d8c86a987e991195d0a6e94a2b7a0`、setup 3,277,719 B / `de023a9f71143e58d00cdff64b8204bfc6d767a4a6f235831f1e598fe6752a3d`。机侧探针 `design/audit/probe105-all-error.mjs`（官方便携包逐字节副本 `ea6b3f…e89fd2`，44 字节空壳 WAV 经拖入事件进清单）：音频转码 / 变速与变调 / 音量标准化 **PASS 3/3**（加入前空态那句 → 拖入后 `tips=1`、`333x18`、`stages=0`、`warns=0`、文案「清单里的文件都读不出来：右键清空后重新加入」→ 右键「清空清单」回空态），窗口屏幕外 `visibleMs=0 fgKept=True`。会红反证：同探针对 2.3.8 旧包三方法 FAIL 3 条（文案仍是空态那句）。

- 2027-01-01 批 AK 发版落地（2.3.9）：代码 commit `6cbfedf` + 预览封印 `42b4e53` + 发版文档 `dbfd2ae` + `f04eb8b`（Cargo.lock 2.3.9，28 道 pre-push 门禁全绿）；CI run 53091195186 success、预览冒烟 run 53091195145 success（均 `f04eb8b`）；tag `v2.3.9` → Release 工作流 run 53091958714 success，Release `draft=False assets=23` https://github.com/yunyu697/transmutio/releases/tag/v2.3.9 ；分发 zip `Transmutio-GPL-2.3.9-portable-win-x64.zip` 4,130,740 B / `a42a53e0…8b180aa`（内 exe `ea6b3f3c…3e89fd2` 与官方 portable 一致 + 9 B `Transmutio.portable`）上传 https://aka.doubaocdn.com/s/tVPaGu5Lbx GET 200 application/zip 字节与 sha 全等；机侧原图 `p105-light.png` 128,117 B / `e7171324…17c14658` 上传 https://aka.doubaocdn.com/s/HFkjWtNaHA GET 200 image/png 字节与 sha 全等，已交付。

## 三十三、批 AL（混流双清单右键表面与拖放分拣 → 2.3.10）

| ID | 内容 | 出口判据 | 状态 |
| --- | --- | --- | --- |
| P-107 | `video-mux` 的 `MuxPanel` 拖入**文件夹**时，文件夹没有扩展名，拖放分拣把它并进第一个（视频）清单展开，里面的音频仍被判「不受支持」跳过；混流面板拖文件夹凑不齐音轨 | 文件夹预展开后按扩展名分拣（或音频清单也能接住文件夹里的音频）；机侧探针断言拖入含视频 + 音频的文件夹后两路齐全；单独一批出包 | 已完成（2.4.0，读数见第三十四节） |

**落地读数（2.3.10，P-106）**：代码改动——`MuxPanel` 两路 `useMediaFiles` 传 `{ surface: false }`，面板自己 `registerSurface("files", ...)` 登记合并表面（`count` = 视频 + 音频条数、`clear` = 两路一起清、`pick` = `addFiles` 两步选文件、`sortable: false`）；`FilesSurface` 新增可选 `sortable?: boolean`，`App.tsx` 主区右键菜单在 `sortable === false` 时不渲染「按文件名排序 / 恢复添加顺序」；`DropController` 新增可选 `extensions?: string[]`，`useMediaFiles` 按 `kinds` 的 `FILTERS` 扩展名并集注册；`src/lib/fileDropTarget.ts` 新增 `dropExtOf` / `partitionDropPaths`，多队列且无列表视图命中坐标时按扩展名分拣（不认识的文件并进第一个队列），单队列或未声明 `extensions` 时保持旧行为；混流空态问号改写（两入口、可直拖、右键清空两路重加）；`tests/file-list.test.mjs` 新增 2 条拖放路由单测。门禁：`tsc --noEmit` 绿、`npm run build` 绿、`npm run test:list` 39 passed / 0 failed、`npm run ship` default=0 / skins=0（165.4 s，135/171 与 147/183 零漂移）、`check-preview-docs` 绿（快照 version=2.3.10 hooks=28 cards=23 inputs=79）、`check-version --tag v2.3.10` 通过、`preview-seal` 重盖（head `39090bd`，尺子 `bf3c0e56aee588a3`，输入 79 个 `4f7777e6b444`）。出包：官方 `build:gpl`（tauri build 217 s）portable 8,418,304 B / `b0f6f3b74cd97c0228a5fc006f9679c61c277bfa0fd563d0af5d72d89c87c0a7`、msi 5,029,888 B / `5200a61249cc3dd3eda8ebf53e8deb1c757f9a01de7e22af0137dc04755d18d7`、setup 3,277,348 B / `ab66f3ea3a0df136af80860c903b52ce58ef6bdb265143d45d28e36b4298cd6b`。机侧探针 `design/audit/probe106-mux-surface.mjs`（官方便携包逐字节副本 `b0f6f3b7…d89c87c0a7`，真实右键 + 拖入事件，样本 `samples/video/base-1080p.mp4` 与 `samples/audio/纯音乐 30s.wav`）：A0 加入前（右键仅「加入文件…」+ 灰掉「清空清单」、无排序两项）→ A1 只拖视频（预览台出现、底栏「视频 base-1080p.mp4 · 未选音频」、无告警、清空可点 hint「1 条」）→ A2 再拖音频（两路齐全、无告警、清空 hint「2 条」）→ A3 右键清空（两路一起清回空态、清空项重新灰掉）→ A4 视频 + 音频一起拖入（各进各清单、清空「2 条」）→ A5 只拖视频后右键清空（视频被清掉回空态），**六段全绿（失败 0）**；窗口屏幕外 `visibleMs=0 fgKept=True`。会红反证：同探针对 2.3.9 旧包 FAIL 18 条（只拖视频右键清空 `disabled`、拖音频「已跳过 1 个不受支持的文件」且底栏「未选音频」、一起拖入音频被跳过）。
- 2027-01-01 批 AL 发版落地（2.3.10）：代码 commit `39090bd` + 预览封印 `791822f` + 发版文档 `7ddc9f6` + `72b57cf`（Cargo.lock 2.3.10，28 道 pre-push 门禁全绿）；CI run 53100485488 success、预览冒烟 run 53100485610 success（均 `72b57cf`）；tag `v2.3.10` → Release 工作流 run 53101276852 success，Release `draft=False assets=23` https://github.com/yunyu697/transmutio/releases/tag/v2.3.10 ；分发 zip `Transmutio-GPL-2.3.10-portable-win-x64.zip` 4,131,102 B / `58a4dc50…f999bf9c`（内 exe `b0f6f3b7…d89c87c0a7` 与官方 portable 一致 + 9 B `Transmutio.portable`）上传 https://aka.doubaocdn.com/s/SccrYMym2I GET 200 application/zip 字节与 sha 全等；机侧原图 `p106-light.png` 546,231 B / `86cf6cda…4f4d3f58`（2854×1730）上传 https://aka.doubaocdn.com/s/AacIa4uqGp GET 200 image/png 字节与 sha 全等，已交付。

## 三十四、批 AM（混流拖入文件夹先展开再分拣 → 2.4.0）

| ID | 内容 | 出口判据 | 状态 |
| --- | --- | --- | --- |
| P-107 | `video-mux` 的 `MuxPanel` 拖入文件夹时，文件夹没有扩展名，拖放分拣把它并进第一个（视频）清单展开，里面的音频仍被判「不受支持」跳过；混流拖文件夹凑不齐音轨 | 文件夹预展开后按扩展名分拣；机侧探针断言拖入含视频 + 音频的文件夹后两路齐全；单独一批出包 | 已完成（2.4.0） |

**落地读数（2.4.0，P-107）**：代码改动——`src/lib/fileDropTarget.ts` 新增 `DropExpandedPaths` / `DropExpander` 类型，`DropController.addPaths` 加第三参 `pre?`；`routeDrop(paths, point, expand?)` 在「多队列且至少一个声明 `extensions` 且有 `expand`」时先用 `expandDirs` 展开，再 `partitionDropPaths(expanded.files, controllers)` 按扩展名分拣，每批把 `{files, directories, truncated}` 交给对应控制器（目录计数与截断只挂第一批），`expanded.files` 为空时回退 `controllers[0].addPaths(paths)` 重走原展开照旧报「文件夹里没有文件」；`src/panels/shared.tsx` 的 `MediaFilesController.addPaths` / `useMediaFiles.addPaths` 加 `pre?`（`pre ?? await api.expandDirs(paths)`），窗口拖放桥调 `routeDrop(payload.paths, point, (list) => api.expandDirs(list))`，`clear()` 一并 `setNotice(null)`；`tests/file-list.test.mjs` 新增 2 条单测（多队列文件夹先展开再分拣且目录计数只挂第一批；只有空文件夹回退默认队列），39 → 41 条。版本 2.3.10 → 2.4.0：版本规则 patch 段上限 10，2.3.11 非法，顺延 minor 段（功能级别仍是缺陷修复）。门禁：`tsc --noEmit` 绿、`npm run build` 绿、`npm run test:list` 41 passed / 0 failed、`npm run ship` default=0 / skins=0（165.7 s，135/171 与 147/183 零漂移）、`check-preview-docs` 绿（快照 version=2.4.0 hooks=28 cards=23 inputs=79）、`check-version --tag v2.4.0` 通过、`preview-seal` 重盖（head `402f4b4`，尺子 `bf3c0e56aee588a3`，输入 79 个 `335bbb04f46d`）。出包：官方 `build:gpl`（tauri build 229 s）portable 8,418,304 B / `e7a6475929a95f3c1a05716d75ba95eb906c7d1f927bd7e0031582fd4c5b9fc9`、msi 5,029,888 B / `30d816a0d39682bc139f3c29767c1e7985443e9e94a3fcba57147436016c0ed3`、setup 3,277,307 B / `ff1dcec3cb6e3c634229aef287885b7e0fc5e02aaf56c621beca47aba422c0b9`。机侧探针 `design/audit/probe107-mux-folder.mjs`（官方便携包逐字节副本 `e7a64759…2c5b9fc9`，临时目录现造混合包 / 纯音频包 / 空文件夹，真实拖入事件，1440×900，`visibleMs=0 fgKept=True`）：B0 起点空态 → B1 拖混合文件夹（预览台出现、底栏「视频 clip.mp4 · 音频 track.wav · 时长 3 s」、告警条只「来自 1 个文件夹」不含「已跳过」、右键清空「2 条」）→ B2 右键清空两路一起清回空态、告警条消失 → B3 拖纯音频文件夹（底栏「未选视频 · 音频 track.wav」、告警条只「来自 1 个文件夹」、右键清空「1 条」）→ B4 拖空文件夹（仍空态、告警条「来自 1 个文件夹；文件夹里没有文件」、右键清空禁用），**五段全绿（失败 0）**。会红反证：同探针对 2.3.10 旧包 FAIL 10 条（B1 底栏「视频 clip.mp4 · 未选音频」+「已跳过 1 个不受支持的文件」+ 清空只报「1 条」；B2 清空后告警条残留；B3 纯音频文件夹整包被跳过、清空禁用）。机侧原图 `p107-light.png` 2854×1730（DPR 2，浅色，混合文件夹两路齐全态）随发版交付。扩展核查：混流两路一次只认第一条可用文件（多拖条目计入右键计数并一起清空但不参与混流，与旧行为一致未改）；同面板多文件夹目录计数合并为「来自 N 个文件夹」不逐个分行；无新登记缺陷。
- 2027-01-01 批 AM 发版落地（2.4.0）：代码 commit `402f4b4` + 预览封印 `5e60bd4` + 发版文档 `5617690` + `881f69d`（Cargo.lock 2.4.0，28 道 pre-push 门禁全绿）；CI run 53105753772 success、预览冒烟 run 53105753739 success（均 `881f69d`）；tag `v2.4.0` → Release 工作流 run 53106537728 success，Release `draft=False assets=23` https://github.com/yunyu697/transmutio/releases/tag/v2.4.0 ；分发 zip `Transmutio-GPL-2.4.0-portable-win-x64.zip` 4,131,189 B / `65fbb6f9…53afcae4`（内 exe `e7a64759…4c5b9fc9` 与官方 portable 一致 + 9 B `Transmutio.portable`）上传 https://aka.doubaocdn.com/s/rTe5dYrVvY GET 200 application/zip 字节与 sha 全等；机侧原图 `p107-light.png` 542,216 B / `ae879c25…c8e885`（2854×1730）上传 https://aka.doubaocdn.com/s/LOukzVKhQl GET 200 image/png 字节与 sha 全等，已交付。
## 三十五、批 AN（图片转 HEIC + 间距两档/紧凑模式 + 默认配色前置 → 2.5.0）

| ID | 内容 | 出口判据 | 状态 |
| --- | --- | --- | --- |
| P-108 | 缺少「图片转 HEIC」真实输出（旧口径把 HEIC 列为不做） | 进程内纯 Rust 编码出 HEIC（HEVC + HEIF），输入白名单与拒绝路径齐备；单测、独立 ffprobe 解码与官方便携包机侧真实编码全绿 | 已完成（2.5.0，6 条 HEIC 单测 + probe108 实机 37,252 B 产物 hevc 解码） |
| P-109 | 切配色或明暗（含跟随系统）时间距会变，没有紧凑模式 | 删除 HIG 尺度覆盖，间距只留标准与紧凑两档；设置 › 外观 ›「紧凑模式」可切；机侧断言切四套配色与浅/深/跟随系统几何不变、紧凑只收窄间距 | 已完成（2.5.0，probe108：标准 field=12px / 紧凑 8px，字号 16px 不变） |
| P-110 | 配色卡「HIG 官方」名称带品牌口径且排最后 | 改名「默认」并移到配色卡最前，外观页旧文案清干净 | 已完成（2.5.0，probe108 首卡名称=默认、无 HIG 字样） |
| P-111 | AVIF / EXIF / HEIC 直接编码命令未解析 `@source` 输出哨兵，默认「源文件夹」报输出目录不存在 | 三个命令都把 `@source` 与空串当写回源目录，自定义目录仍校验 | 已完成（2.5.0，probe108 实机写回源目录产出 `.heic`） |

**落地读数（2.5.0，P-108/109/110/111）**：代码改动——新增 `src-tauri/src/heic.rs`（`heifer = 1.12.1` 纯 Rust HEVC 编码 + HEIF 封装，default-features=false, features=["heic","encoder"]，质量 1–100 默认 70、速度 1–10 默认 6，输入只认 jpg/jpeg/png/webp/bmp/tif/tiff，拒绝 gif/heic，保留透明、不缩放不旋转、不保留 EXIF/ICC，只写副本、同名 ` (1)`、临时文件原子改名、校验 `ftyp` 与 HEIC 品牌）；`lib.rs` 注册 `encode_heic` 命令并新增 `direct_output_dir` 把 `@source` / 空串视作写回源目录（同用于 `encode_avif` / `write_exif`）；`preview.rs` 的 image 方法清单加 `image-heic`；前端新增 `HeicPlan.tsx`、`HeicPanel`、`catalog.ts` `image-heic`、预设/CfgSheet/api/App 路由；`preview-probe.cjs` 加 `encode_heic` mock、`__heicBad` 与 HEIC 预览段，`preview-cards.json` 注册 `heic`（总卡 24 / keyLines 46 / must 146），mock 图片识别补 `heic`；`styles.css` 删除 `:root[data-skin="hig"]` 字号/行高/圆角/控件高覆盖并新增 `:root[data-density="compact"]` 间距令牌（space-2=3,3=4,4=6,5=8,6=12,7=16,8=24,9=32；role inline=3,control=6,field=8,block=12,region=16,page=24），`settings.ts` 加 `compactMode`（默认 false，sanitize 兜底）并由 `syncTheme` 写 `data-density`，`App.tsx` 初始化/effect/resync 全传；`SettingsSheet.tsx` 新「紧凑模式」Field、配色卡 `hig` 改名「默认」并移到最前、清旧 HIG 文案。门禁：`cargo test --lib` **240 passed / 0 failed**（234 + HEIC 6）、`check-rust-style` 绿（fmt + clippy）、`p2-check` 新增 `heic_matrix` 编译通过、`tsc --noEmit` 绿、`npm run build` 绿、`npm run test:list` 41 passed / 0 failed、`npm run ship` default=0 / skins=0（173.0 s，default 139 对象 / 175 行、skins 151 对象 / 187 行）、`preview-seal` 重盖（尺子 `4b0a63dcef09a921`，输入 80 个）、`check-preview-docs` 与 `check-version --tag v2.5.0` 通过。出包：官方 `build:gpl`（tauri build 255 s）portable 9,261,056 B / `9a3aef41322d7fd5c5d9436a1883d9414d400bacb14d05f0e0a196272d44a11a`、msi 5,419,008 B / `7f89dcf8325b41d892b527ae266d216e823ae52fb3d172d653e7e27664644fa0`、setup 3,572,137 B / `2e567b455361af0d1b18cf7b9a2cd2191a7de6a8f52648c08c301c3af09f46c5`。机侧探针 `design/audit/probe108-heic-spacing.mjs`（官方便携包逐字节副本 `9a3aef41…d44a11a`，1440×900，`visibleMs=0 fgKept=True`）：PASS 失败 0——配色卡 5 张首卡「默认」、无 HIG 字样；标准 field=12px / space5=12px；切石墨/深海/暖砂/苔原与浅/深/跟随系统（含 emulateMedia 切系统明暗）令牌/字号/控件高/行高/面板几何全等；紧凑 field=8px / space5=8px、字号 16px 不变，关闭回标准；真实拖入 `samples/image/中文 图片.png` 点「开始转 HEIC」产出 37,252 B `heic-样本.heic`，`ftyp` 签名通过、ffprobe 解出 `codec_name=hevc`、底栏「1/1 成功 · 只写副本」。扩展核查：同一直接编码通路 AVIF/EXIF 也受 `@source` 影响，随 P-111 一并修；HEIC 输入解码仍不支持、在 FEATURE-GAP 如实写明。- 2027-01-01 批 AN 发版落地（2.5.0）：代码 commit `08ee419`（HEIC/间距/默认配色）+ 预览封印 `d4477ec` + 哨兵修复 `9de3b27` + 发版文档 `a5d5f54` + 判据快照 `44a705d`（28 道 pre-push 门禁全绿）；CI run 53115349379 success、预览冒烟 run 53115349447 success（均 `44a705d`）；tag `v2.5.0` → Release 工作流 run 53116046106 success，Release `draft=False assets=23` https://github.com/yunyu697/transmutio/releases/tag/v2.5.0 ；分发 zip `Transmutio-GPL-2.5.0-portable-win-x64.zip` 4,521,919 B / `a4ad86ea…c8fe1f0`（内 exe `9a3aef41…d44a11a` 与官方 portable 一致 + 9 B `Transmutio.portable`）上传 https://aka.doubaocdn.com/s/p5b3VNc4Hz GET 200 application/zip 字节与 sha 全等；机侧原图 `p108-heic.png` 210,843 B / `73fc4b93…ad2ef9` 上传 https://aka.doubaocdn.com/s/iGgoVWWGOK、`p108-settings.png` 233,608 B / `90b1b49b…2d2a263` 上传 https://aka.doubaocdn.com/s/lA5giKIUsH、`p108-compact.png` 236,288 B / `12405f53…6d2990` 上传 https://aka.doubaocdn.com/s/TR1VTsfVzx，均 GET 200 image/png 字节与 sha 全等，已交付。

## 三十六、批 AO（跟随系统解析结果并入标签行 → 2.5.1）

| ID | 内容 | 出口判据 | 状态 |
| --- | --- | --- | --- |
| P-112 | 2.5.0 从浅色/深色切到「跟随系统」时设置窗口行距仍会变：`SettingsSheet` 在明暗分段控件下新增一行 `.mode-resolve`，把「明暗」字段从 54px 撑到 83px，弹窗从 601px 撑到 629px，下方各行整体下移 | 解析结果并入「明暗」标签行右侧（`.field-aside`），不新增行；切浅色/深色/跟随系统时设置弹窗、各字段矩形与滚动区度量全等；CI 与机侧探针均加断言 | 已完成（2.5.1，setup-ui 203 PASS / 0 FAIL；probe108 官方便携包 PASS 失败 0） |

**落地读数（2.5.1，P-112）**：根因——不是间距令牌随明暗变，而是「跟随系统」多渲染了一行解析说明，把「明暗」字段高度从 54px 撑到 83px、弹窗从 601px 撑到 629px，下方字段整体下移 16px（2.5.0 的 probe108 只比了令牌和 modal 宽高，没有比完整几何，漏掉了这一项）。代码改动——`src/panels/shared.tsx` 的 `Field` 新增可选 `aside`，渲染在 `<label>` 行右侧的 `.field-aside`（`margin-left:auto`、11px、fg2、不换行省略）；`src/components/SettingsSheet.tsx` 把「跟随系统」的解析结果从控件下方的 `.mode-resolve` 行移入 `Field aside`，文案仍为「当前解析：浅色/深色（系统偏好）」，非跟随系统时不渲染；`src/styles.css` 删 `.mode-resolve` 独立块样式并加 `.field-aside`；`design/audit/probe19-followsys-shot.mjs` 改查 `.field-aside`；`scripts/setup-ui-check.mjs` 新增 2 条断言（浅/深/跟随系统三态 `modal/body/scroll/secs/fields` 矩形全等；`.field-aside` 只在跟随系统出现且文案匹配），201 → 203 PASS；`design/audit/probe108-heic-spacing.mjs` 的 measure 扩到全设置几何（modal/body/scroll/secs/fields），四套配色与浅/深/跟随系统循环逐项比几何，新增 `--shot-follow`，并断言非跟随系统无 aside、跟随系统 aside 文案随模拟系统明暗变化。门禁：`tsc --noEmit` 绿、`npm run build` 绿、`npm run test:list` 41 passed / 0 failed、`node scripts/setup-ui-check.mjs` 203 PASS / 0 FAIL、`npm run ship` default=0 / skins=0（173.8 s，139/175 与 151/187 零漂移）、两段 `--judge` 后 `preview-seal --write` 重盖（head `aa924eb`，尺子 `4b0a63dcef09a921`，输入 80 个 `dd41a56060df`）、`check-preview-docs` 与 `check-version --tag v2.5.1` 通过。出包：官方 `build:gpl`（tauri build 229 s）portable 9,261,056 B / `85db14e48cfd5e9be0bec1db6750e3de3db16034c646a5a1732f128981efabe4`、msi 5,419,008 B / `babc7a16e2549f8759ffb61e52232882c02575ffc822cb334e9fa1e7e594bcb7`、setup 3,572,126 B / `cf8690a0f30fb02da239571f20b0e75f2ef070d8881e267f284b4afde1ee9328`。机侧探针 `design/audit/probe108-heic-spacing.mjs`（官方便携包逐字节副本 `85db14e4…981efabe4`，1440×900，`visibleMs=0 fgKept=True`）：PASS 失败 0——切四套配色与浅/深/跟随系统时 modal / body / scroll / 全部 section 与 field 矩形全等；跟随系统时 `.field-aside` 文案随模拟系统明暗变化、非跟随系统时不显示；HEIC 产物仍为 37,252 B、ffprobe 仍解出 hevc。扩展核查：同 UI 中只有明暗字段会随状态多出说明行，已一并收进标签行；`SettingsSheet` 其他字段无状态相关高度变化。
- 2027-01-01 批 AO 发版落地（2.5.1）：代码与发版文档、预览封印合并提交 `638525f`（28 道 pre-push 门禁全绿）；CI run 53120371711 success、预览冒烟（干净克隆）run 53120371656 success（均 `638525f`）；tag `v2.5.1` → Release 工作流 run 53121100909 success，Release `draft=False assets=23` https://github.com/yunyu697/transmutio/releases/tag/v2.5.1 （publishedAt 2027-01-01T10:04:18Z）；分发 zip `Transmutio-GPL-2.5.1-portable-win-x64.zip` 4,522,018 B / `29e3a1ff9518e5f4d55a950b15897e76474e4ccd8063858b273d49f91d044499`（内 `Transmutio.exe` 9,261,056 B / `85db14e48cfd5e9be0bec1db6750e3de3db16034c646a5a1732f128981efabe4` 与官方 portable 一致 + 9 B `Transmutio.portable`）上传 https://aka.doubaocdn.com/s/UfyUgyxvua GET 200 application/zip 字节与 sha 全等；机侧原图 `p112-settings.png` 233,461 B / `87e0eec77fa848526ed968376ab1c1d5a667f469704dafbb686dfabc52729584` 上传 https://aka.doubaocdn.com/s/T5c2wLq8y3、`p112-follow.png` 258,266 B / `555b9cf07ac350d782dac3345cee02eb08917a79ab2ec91cdc4080b001f0205e` 上传 https://aka.doubaocdn.com/s/z995cPgyzv，均 GET 200 image/png 字节与 sha 全等。