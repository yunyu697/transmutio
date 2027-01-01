# 预览链路验收手册

九张预览卡的几何、配色、状态、字体已经是基线；改了就会红。这页只回答两件事：**东西在哪**、**红了按什么顺序修**。

不放在文档站，是故意的：这页和代码在同一个仓库、同一次提交里，改判据的人顺手就要改它。

<!-- exit-codes
gate: 0 1 2 3 4 5 6 7
structure: 0 1 8
registry: 0 6
structure-check: 0 8
inputs: 0 9
baseline: 0 11
smoke: 0 1
seal: 0 12 13 14 15
gates-check: 0 16
rust-style: 0 17
hooks-installed: 0 18
release-provenance: 0 19
decisions: 0 20
selftest-coverage: 0 21
selftest-colors: 0 1
-->
上面那段是给 `node scripts/check-preview-docs.mjs` 校对的：它会把各脚本的 `--exit-codes` 输出读回来，和这里逐个比。**改退出码忘了改这一页，提交会被拦**（exit 1）。

## 一、四类文件，别搞混

| 类别 | 文件 | 什么时候动 | 动了要不要重跑 |
| --- | --- | --- | --- |
| 尺子 | `scripts/preview-probe.cjs`、`preview-registry.cjs`、`preview-cards.json`、`check-preview-*.mjs` | 改采集、改判据、加卡登记 | 要。改尺子后界面没变 → `--judge`（秒级）；不肯判就老实重测 |
| 期望 | `scripts/preview-probe.expect.json` | 只由 `--update` / `--accept` 写 | 不要手改。手改等于把基线改成「我觉得应该这样」 |
| 报告 | `samples/preview-probe.<mode>.json`、`samples/preview-structure.<mode>.json` | 每次跑自动写 | `samples/` 在 `.gitignore`，不入库 |
| 产物 | `dist/index.html` 等 | `npm run build` | 重建后旧结构戳自动作废 |

判据集合 = `scripts/preview-*.{cjs,mjs,json}`，**但排除 `preview-probe.expect.json`**（基线是被量的对象，不是尺子）。

结构戳里另存一个「尺子指纹」`than`：探针、注册表模块、清单、基线四份内容的短哈希。改了其中任何一份而不重跑结构比对，戳立刻过期（`structure-check=8`）。只记 `dist` mtime 的老做法治不了这个——改完探针，旧戳照样替新尺子背书。

每张卡还要在清单里声明 `prefixes`（如 `["pv","sq"]`，写裸名不带点）。颜色门禁的扫描面由它派生，而不是靠脚本里手写一张前缀表：那张表曾经漏掉 `.fm-` / `.lv-` 两个命名空间，57 条规则的颜色没人看；新卡换个前缀也能整片逃出去。卡漏声明 `prefixes`、或声明的命名空间在源码里找不到，`registry=6`。

## 一补、新机器从零跑一遍（已固化成脚本）

这件事现在是 `node scripts/preview-smoke.mjs` 干的，不用再照着表手敲。它在系统临时目录里 clone 一份、装依赖、build、逐道跑门禁，跑完把目录删掉（不可逆，不进回收站）。里面有一条 `preview-seal --portable`：封印记的哈希必须在**别人 clone 出来的目录**里算得出来，这条就是「换台机器还成立」的日常回归（它在 Windows 的 CRLF 检出上真的红过一次，见下）。

```
node scripts/preview-smoke.mjs                 # 全流程，约 70 s（Windows / node 22 / Chrome 158 实测 71.7 s）
node scripts/preview-smoke.mjs --with-structure # 再跑两段结构比对，约 3.5 分（实测 217 s）
node scripts/preview-smoke.mjs --from <git-url|本地路径> --dir <目录> --keep
```

| 开关 | 作用 |
| --- | --- |
| `--from <url\|path>` | 克隆源，默认取本仓 `remote.origin.url`；CI 里传自己的 checkout 目录 |
| `--dir <path>` | 跑到哪个目录，默认系统临时目录里新建；给了就复用（会先建出来） |
| `--skip-install` | 跳过 `npm ci`（只有已装好依赖的目录才用得上） |
| `--with-structure` | 加跑两段结构比对并核对结构戳 |
| `--keep` | 跑完不删，留着看 |

它断言的顺序就是下表，只有七件事，且每一步都断言**具体退出码**而不是「没崩」：

| 步 | 命令 | 期望 | 实测 |
| --- | --- | --- | --- |
| 1 | `git clone --depth 1 <repo>` | 0 | 5.8 s |
| 2 | `npm ci` | 0 | 8.7 s（81 包） |
| 3 | `npm run build` | 0（含色源自检 + `tsc` + `vite build`） | 20.7 s |
| 4 | `selftest` / `registry` / `inputs` / `baseline` / `docs` / `gates` | 全 0 | 11.5 / 0.2 / 0.6 / 0.2 / 1.3 / 0.1 s |
| 5 | `preview-probe.cjs --gate` | **2**（还没有报告，属预期，不是坏了） | 0.5 s |
| 6 | `check-preview-structure.mjs` | **8**（还没跑过结构，属预期） | 0.1 s |
| 7 | `npm run hooks:install` + 查 `pre-push` 索引位 | 0 且 `100755` | 1.4 s |

`--with-structure` 会在这之后接着跑两段结构，并要求 `check-preview-structure` 从 8 变成 0——这一步才第一次写 `samples/`。

**为什么它没进 pre-push**：它要网络、要 `npm ci`、要 70 s，而推送前已经有十四道（含 165 s 的两段结构与一道 20 s 的引导页渲染）。它回答的是「换机器/换干净目录还成立吗」——这个问题按环境问一次就够，不必每次推送都问。它靠两件事不腐烂：断言的是具体退出码而不是「没崩」，以及 `--exit-codes` 接进了 `check-preview-docs`（README 写的 0/1 和代码不一致就红）。

四条容易踩的：

- **`check-preview-structure` 在第一次跑结构之前是 8**，这是预期：它说的是「这一版 dist 还没跑过结构比对」，不是「结构不对」。
- **`--exit-codes` 不依赖 `dist`**。它以前会先检查 dist，新克隆和 CI 第一步都还没有 dist，于是文档对账整条链起不来（`check-preview-docs` 会连堆栈一起炸出来）。现在这一条被挪到 dist 检查之前。
- **`scripts/hooks/pre-push` 必须是 `100755`**。它是被 `core.hooksPath` 直接调用的，权限位是 644 时 Git 在 macOS / Linux 上**静默跳过**——钩子看起来装好了，其实一次都没跑。改过这个文件后确认一次 `git ls-files -s scripts/hooks/pre-push` 仍是 `100755`。
- **临时目录的 8.3 短名会让 `vite build` 挂**。`%TEMP%` 常被展开成 `C:\Users\TYLERZ~1\...`，vite 的 `html-inline-proxy` 拿路径当模块键，短名和长名对不上，报 `No matching HTML proxy module found`——看上去像源码坏了，其实是路径。脚本里 clone 完先 `realpathSync.native` 展开成长路径。**手工在短名目录里 build 遇到这条，别去改源码。**





| 命令 | 干什么 | 启浏览器 | 大约 |
| --- | --- | --- | --- |
| `node scripts/check-preview-gates.mjs` | pre-push 的门禁清单与判据规模有没有缩水 | 否 | 0.1 s |
| `node scripts/check-preview-registry.mjs` | 源码 `data-pv` ↔ 清单 ↔ 采集行三方对齐 | 否 | 0.2 s |
| `node scripts/check-preview-inputs.mjs` | 会进 dist 的输入有没有被完整收下（根目录不留没登记的构建输入） | 否 | 0 ms |
| `node scripts/check-preview-baseline.mjs` | 基线里的「接受留痕」是否完整（每次 accept 都留下时间/提交/接受了什么） | 否 | 0 ms |
| `node scripts/check-preview-structure.mjs` | 这一版 dist 有没有跑过结构比对 | 否 | 0 ms |
| `npm run verify:preview:gate` | 门禁：报告新、dist 新、判据新、基线一致、无报错 | 否 | 0.6 s |
| `npm run verify:preview:judge` | 界面没变、只是尺子变了 → 重判并盖 `judgeStamp` | 否 | 0.8 s |
| `npm run verify:preview:all` | 两段并行全量（默认 + 皮肤） | 是 | ~3 分半 |
| `npm run verify:preview:structure` | 两段并行只比结构（不写报告、不碰基线） | 是 | ~4 分 |
| `npm run verify:preview:accept` | 拿上一份报告刷基线（确认过漂移再用） | 否 | 0.3 s |
| `node scripts/selftest-preview-gates.mjs` | 门禁自检：好输入 0、坏输入各自那道码 | 否 | 1 s |
| `node scripts/preview-seal.mjs` | 封印：入库凭据与当前源码/判据/基线/报告是否还是同一份 | 否 | 0.3 s |
| `node scripts/preview-smoke.mjs` | 干净克隆从零走一遍（见「一补」） | 是 | ~70 s |
| `npm run ship` | build → 并行全量 → 并行 gate | 是 | ~4 分 |

皮肤段单独跑：`--skins` 加在任意子命令后面（`npm run verify:preview -- --skins`）。

## 二补、入口只有九个，且每个都写清了会不会改文件

前面的门证明「每条路都合格」，证明不了「路被数齐了」。新增一个 `--force` 或 `--rebuild`，它可能悄悄写报告、写基线、写结构戳，而没人记得登记。所以入口本身也立一张表：探针里的 `MODES` 是唯一声明，`--exit-codes` 会把它一并吐出来，`check-preview-docs` 拿它跟源码里的 `ARGS.has("…")` 双向对账——**源码里有而表里没有 → `docs=1`；表里有而源码里没有（删了开关忘了删登记）→ `docs=1`。**

| 入口 | 干什么 | 会改什么文件 |
| --- | --- | --- |
| 默认采集（无开关） | 启浏览器跑一遍 | 报告；干净通过时顺带结构戳 |
| `--update` | 重采并重建基线 | 报告 + 基线（history 留痕） |
| `--accept` | 拿上一份报告刷基线 | 基线（history 留痕） |
| `--compare-only` | 只比不判 | 不改文件 |
| `--gate` | 提交前门禁 | 不改文件 |
| `--judge` | 按当前判据重判 | 报告（重写 `judgeStamp`） |
| `--structure` | 只比行名集合 | 结构戳 |
| `--skins` | 切皮肤段（配合上面任一） | 不改文件 |
| `--exit-codes` | 打印退出码与入口表 | 不改文件 |

<!-- modes
默认采集: report structure
--update: report baseline
--accept: baseline
--compare-only: -
--gate: -
--judge: report
--structure: structure
--skins: -
--exit-codes: -
-->


## 三、退出码

`--gate` / `--judge`（同一套码）：

| 码 | 含义 | 第一反应 |
| --- | --- | --- |
| 0 | 通过 | — |
| 1 | 基线漂移，或页面有报错 | 看清单，确认是自己改的 → `accept`；不是 → 修 |
| 2 | 没有报告，或没有基线 | 先 `build` 再采集 |
| 3 | 报告早于源码，或按旧判据判的 | 改了界面 → 重测；只改了尺子 → `judge` |
| 4 | dist 早于源码 | `npm run build` 再采集 |
| 5 | 模式错配（default 报告拿去判 skins） | 用对段 |
| 6 | 预览卡注册表不通过 | `check-preview-registry` 看具体是哪张卡 |
| 7 | 环境不一致（平台 / Chrome 大版本 / dpr / 视口 / 字体度量） | 回基线那台机器；确实要比 → `PROBE_ALLOW_ENV_MISMATCH=1` |

`--structure`：0 一致；8 行名集合不等；1 结构没变但有报错或注册表问题。
`check-preview-registry`：0 通过；6 不通过。
`check-preview-structure`：0 通过；8 没戳 / 戳过期 / 缺一段。
`check-preview-inputs`：0 通过；9 根目录有「像构建输入却没人收」的文件。
`check-preview-baseline`：0 通过；11 基线形态不对（没有 history / 留痕被清空 / updatedAt 对不上）。
`preview-seal`：0 通过；12 没有封印；13 封印过期；14 封印形态不对（凭据本身不可信）；15 封印不是为这条历史线盖的（`head` 不在当前提交的祖先里；浅克隆里判不了就跳过，不假装判过）。
`check-release-provenance`：0 这个提交的 backend / frontend / ui-headless 三条都 completed + success；19 没证（没有记录 / 还在跑 / 红了 / 压根取不到）——**判不了也按 19**。

## 三补三、门禁清单本身也有判据（exit 16）

前面那道封印挡的是「跳过钩子」，挡不住更省事的一种：**把钩子里的一道门删掉**。少一行 `node scripts/…` 不会有任何症状——本地照样绿、CI 只判封印也不管，而「这次没验」和「验过了」在推送记录里长得一模一样。

所以清单本身也立一条判据，五份东西互相对：

| 文件 | 角色 |
| --- | --- |
| `scripts/hooks/pre-push` | 事实：推送前实际跑了哪几道、什么顺序（`node scripts/…` 那一行就是一道） |
| `.github/workflows/ci.yml` | 事实：CI 每个作业跑了哪些 `node scripts/…`（`--portable` 这类开关也算承诺） |
| `.github/workflows/release.yml` | 事实：`v*` 标签那条发版流水线跑了哪些 `node scripts/…`（见三补七） |
| 本页的 `gate-list` / `ci-gates` / `release-gates` 块 | 登记簿：对外承诺的清单 |
| `preview-gates.json`（仓库根，入库） | 棘轮：清单、CI 步骤、发版步骤与判据规模的快照 + 每次改动的理由 |

两件事会红：**清单对不上**（少一道、多一道没登记、顺序换了、CI 或发版里那一步的开关丢了），以及**判据规模缩水**（门禁道数、CI 步数、发版步数、卡数、keyLines、must 关系数、基线场景数变少）。想真删一道门，必须 `--write --note "为什么"`——于是删除在 diff 里必然跟着一句理由，而不是一次静默瘦身。

CI 也登记，是因为它挡的正是钩子挡不住的场景：`git push --no-verify` 之后，钩子里删掉的那道门不会红，但 CI 里少一步同样不会红——除非有人替 CI 数一遍。`smoke.yml` 不登记：它只有一步、且用 `node @a` 数组拼参数，没有字面 `node scripts/…` 行可数；它问的是「干净克隆从零能不能跑」，不是「跑了几道门」。

顺带修一个同源的洞：`smoke.yml` 的 `push.paths` 原来只匹配 `scripts/preview-*`，而 `check-preview-*.mjs` 与 `selftest-*.mjs` 一个都不在里面——「门禁脚本一改就自己跑冒烟」这条承诺，对 `check-preview-*` 实际是空话（`5f8f7bc` 加 `check-preview-docs.mjs` 时冒烟就没触发）。现在补上 `check-preview-*`、`selftest-*`、`run-parallel.mjs`。

```
node scripts/check-preview-gates.mjs                         # 对账（约 0.1 s）
node scripts/check-preview-gates.mjs --write --note "理由"    # 改完清单/判据后盖新快照
node scripts/check-preview-gates.mjs --exit-codes            # 0 / 16
```

<!-- gate-list -->
- check-preview-gates.mjs
- check-preview-hooks.mjs
- selftest-preview-gates.mjs
- check-preview-registry.mjs
- check-preview-inputs.mjs
- check-preview-baseline.mjs
- check-preview-docs.mjs
- check-decisions.mjs
- check-rust-style.mjs
- check-preview-colors.mjs
- check-placeholder-units.mjs
- check-px-readout.mjs
- check-pct-readout.mjs
- check-head-line.mjs
- check-shutdown-watchdog.mjs --self-test
- lib/readout-rules.mjs --self-test
- lib/gate-rules.cjs --self-test
- selftest-preview-colors.mjs
- selftest-preview-gates.mjs --self-test
- check-selftest-coverage.mjs
- check-docs-control-chars.mjs --self-test
- check-docs-control-chars.mjs
- check-measure-imports.mjs
- preview-seal.mjs
- check-preview-structure.mjs
- preview-probe.cjs --gate
- preview-probe.cjs --skins --gate
- setup-ui-check.mjs
<!-- /gate-list -->

CI 那侧同样登记，同样是棘轮管的（删一行 CI 步骤一样没有症状，而 CI 是我们唯一拦得住「本地手快」的那一侧）：

<!-- ci-gates -->
- frontend: selftest-preview-gates.mjs, check-preview-registry.mjs, check-preview-docs.mjs, check-preview-gates.mjs, preview-seal.mjs --portable, check-preview-inputs.mjs, check-preview-baseline.mjs
- ui-headless: selftest-preview-gates.mjs, check-preview-registry.mjs, check-preview-docs.mjs, check-preview-gates.mjs, preview-seal.mjs --portable, check-preview-inputs.mjs, check-preview-baseline.mjs, panel-persist-check.mjs, preview-probe.cjs --structure, preview-probe.cjs --skins --structure
<!-- /ci-gates -->

发版那侧也登记。`v*` 标签可以打在一个从没走过 CI 的提交上，那时发出去的安装包没有任何判据背书——而 tag 的推送同样不会报错：

<!-- release-gates -->
- guard: version-rules-test.mjs, check-version.mjs --tag, selftest-preview-gates.mjs, check-preview-registry.mjs, check-preview-docs.mjs, check-preview-gates.mjs, preview-seal.mjs --portable, check-release-provenance.mjs --sha
- ui-gate: setup-ui-check.mjs
- build: check-version.mjs --tag --skip-alpha-sequence --binary, check-version.mjs --tag --skip-alpha-sequence --binary, release-checksums.mjs
- build-macos: check-version.mjs --tag --skip-alpha-sequence --binary, check-version.mjs --tag --skip-alpha-sequence --binary, release-checksums.mjs
- release: release-manifest.mjs --flat --tag --partial, release-checksums.mjs --flat --normalize-names
- attach-macos: release-manifest.mjs --flat --tag, release-checksums.mjs --flat --normalize-names
<!-- /release-gates -->

这三块（`gate-list` / `ci-gates` / `release-gates`）与 `preview-gates.json` 是同一份承诺的四种说法，任一处不一致都是 `16`。

这道门自己也在清单里（hook 第一道、CI 两个作业各一步）：删掉它，快照里那一条就对不上，`--no-verify` 之外没有任何办法让它悄悄消失。

## 三补四、Rust 侧的两道门也搬到本机（exit 17）

三补三数齐了「本机跑几道」，但数的是**预览链路**那几道。backend 那一侧不在清单里，也不在任何人眼里：`cargo fmt --check` 与 `cargo clippy --all-targets --features dev-tools` 这两个 CI 步骤，本机从来没跑过。

这不是「顺手再跑一遍 CI」的勤奋问题：这两道门能抓的东西，本机别的命令**结构上看不见**。

| CI 步骤 | 抓什么 | 本机为什么看不见 |
| --- | --- | --- |
| `cargo fmt --check` | 换行与缩进（实测 216 行，全是长调用该断行没断） | `cargo test` 不管格式，`cargo build` 也不管 |
| `cargo clippy --all-targets --features dev-tools` | 只有 `dev-tools` 才编译的 bin（`src-tauri/src/bin/p2-check.rs`），实抓 `E0063`：`SeqParams` 少 `fit` | 默认 feature 的 `cargo test` / `cargo build` 根本不编译那个 bin |

于是「本机全绿」和「CI backend 必红」可以长期同时成立——红不是因为环境不同，是因为本机没跑那道门，而也没人打开 Actions 去看。

```
node scripts/check-rust-style.mjs              # 0 / 17；有缓存约 10 s（fmt 0.9 s + clippy 8.7 s）
node scripts/check-rust-style.mjs --exit-codes # 给 check-preview-docs 对账
```

它不发明判据：命令与 `ci.yml` 逐字相同（连 `--manifest-path` 都一样）。`cargo` 找不到、`src-tauri` 不在都算 17——**缺件不能当成通过**。钩子里排在 docs 之后：先证明清单齐、再证明文档没漂，最后才花那 10 秒去编译 Rust。

CI 那侧不重复登记：`ci.yml` 跑的是 `cargo` 本身，不是这个 node 包装；把包装再塞进 CI 只是把同一件事跑两遍。

## 三补五、钩子自己也在判据里（exit 18）

三补三管「清单齐不齐」，三补四管「CI 那侧有没有数」。这两道判的都是**仓库里**的 `scripts/hooks/pre-push`——可推送时 git 执行的是**有效 hooks 目录**里的那份，两者可以不是同一个文件：

| 常见情形 | 实际发生什么 | 之前的外观 |
| --- | --- | --- |
| 新克隆 / 换机器，没跑 `npm run hooks:install`（`core.hooksPath` 未设） | git 去 `.git/hooks/` 找 `pre-push`，那里没有 → **一道门都不跑** | 全部「通过」，因为没有任何东西在跑 |
| `core.hooksPath` 指到别处，或留了一份旧副本 | 跑的是旧清单，少掉新加的几道（Rust、本门自己） | 同上：不尖叫、不报错 |

`check-preview-hooks.mjs` 断言的是**实体**：问 git 要 `core.hooksPath` 解析出的目录 → 里面必须有 `pre-push` → 与仓库那份归一换行后同哈希 → POSIX 上还要有执行位。三件事任一不成立就 `18`。

```
node scripts/check-preview-hooks.mjs              # 0 / 18；约 0.05 s
node scripts/check-preview-hooks.mjs --exit-codes # 给 check-preview-docs 对账
```

它只能在本机跑（CI 的 checkout 从不 `hooks:install`，装上也没人触发），所以**不进 ci.yml**；反过来由 `preview-smoke.mjs` 在干净克隆里 `hooks:install` 之后跑一次，证明「装完真的指对」——这一条是本机判据在服务端的唯一一处实证。

反证实测：`git config core.hooksPath .git/hooks` → `18`（目录里没有 `pre-push`）；往那里放一份同路径的旧副本（尾部多一行注释）→ `18`（印出 `仓库 d9ac8b17 / 实际 bbc1eef2`）；改回 `scripts/hooks` → `0`。

**剩下的洞只有一条**：`git push --no-verify`。它绕过的不是某一道门，是「钩子这一层」本身；本机任何脚本都拦不住它——那需要用 GitHub ruleset 把 `main` 变成「必须 PR + 四个作业绿才能合」，属于流程改动，另行决定。

## 三补六、新机器上手：另一台 Windows 的实测（没有新退出码）

前两节证明的是「CI 那侧」和「干净克隆」，这一节补第三类：**别人的机器**。实测环境是第二台 Windows（MS-7B54，与主力机不同机器），从零开始只做下面这条顺序，全程 3 分钟出头：

```
git clone --depth 1 <repo> && cd <repo>
npm ci                     # 5.5 s（锁文件指向 registry.npmjs.org，这台机器直连可用；被墙就换 --registry）
npm run build              # 10 s
npm run hooks:install      # core.hooksPath=scripts/hooks
node scripts/check-preview-hooks.mjs   # 18 → 0，装完这一条必须过
```

| 前置 | 实测版本 | 缺了会怎样 |
| --- | --- | --- |
| git | 2.56.1.windows.1 | 什么都做不了 |
| node / npm | 22.23.2 / 10.9.8 | 所有 node 门都起不来 |
| cargo + rustc + **clippy 组件** | 1.99.1 / 1.99.1 / clippy 0.1.99 | `check-rust-style` 判 17（提示会指「修格式」，别被带偏——先看是不是工具没装） |
| 浏览器 | 本机只有 Edge 158.0.4370.45，**没有 Chrome 158.0.8127.108** | 探针两段（`--structure` / `--gate`）与 `panel-persist-check` 跑不了，只能靠 CI 的 windows-latest |

静态门在这台机器上的实测（干净克隆、还没采报告）：

| 命令 | 首跑 | 说明 |
| --- | --- | --- |
| `selftest-preview-gates.mjs` | `0`，约 50 s | 全过；项数看末行输出（会随判据增删而漂，正文不抄数），跨机器不需要额外准备 |
| `check-preview-{registry,inputs,baseline,docs,gates}.mjs` | 全 `0`，合计 2.3 s | 一次都没红 |
| `preview-seal.mjs --portable` | `0`，0.4 s | 跨机可比那部分哈希一致 |
| `check-preview-structure.mjs` | **`8`** | 干净克隆没跑过结构比对，这是**预期**，不是故障 |
| `preview-probe.cjs --gate` | **`2`** | 没有报告，同样预期；`samples/` 是 gitignore 的 |
| `check-preview-hooks.mjs` | **`18`** → `0` | 装之前的正常表态；装完必须变 0 |
| `check-rust-style.mjs` | `0`，**145.2 s** | fmt 2.1 s + clippy 143.0 s（首次编译全部依赖）；之后有缓存约 3 s |
| `verify:formats` / `version:test` / `version:check` | `0`，各约 0.9 s | 32/32、18 项、版本一致 |

新机器上「三道红」完全可以同时出现而不代表坏了：`structure=8`、`gate=2`、`hooks=18`——它们分别表示「没采过」「没报告」「没装钩子」，正是干净克隆该有的样子。**先把这三条读成预期，再去看真正的红**，否则第一次上手的人会把它们当故障排查。

## 三补七、发版那条流水线也要数一遍（还是 exit 16）

三补三数了钩子和 CI，三补四补了 Rust，三补五补了钩子实体，三补六证了别人的机器。四道加起来仍然漏一条路：**`v*` 标签可以打在任何一个提交上**。

```
git tag v0.9.3-alpha.7 <本地某个从没 push 过、也没走过 CI 的提交>
git push origin v0.9.3-alpha.7    # 触发 release.yml，直接出三平台安装包并建 Release
```

这条推送不报任何错，`guard` 作业当时只做两件事：版本规则自测、tag 与版本文件一致。也就是说，**一个判据全红、文档漂移、封印过期、注册表多一张卡的提交，照样能发版**——而发出去的安装包是给用户装的。

所以 `release.yml` 成了第五份事实，`guard` 作业补六步（前五步纯静态读文件，不启浏览器、不编 Rust、不需要 `npm ci`；第六步只读 GitHub 的 check-runs）：

| 新增步骤 | 判什么 | 本机同命令实测 |
| --- | --- | --- |
| `selftest-preview-gates.mjs` | 门禁自己没坏 | `0`，约 50 s |
| `check-preview-registry.mjs` | 源码 `data-pv` ↔ `preview-cards.json` 双向对齐 | `0`，0.2 s |
| `check-preview-docs.mjs` | 本页退出码表 ↔ 代码常量 | `0`，1.8 s |
| `check-preview-gates.mjs` | 五份事实（钩子 / CI / 发版 / 登记簿 / 快照）互对 | `0`，0.2 s |
| `preview-seal.mjs --portable` | 源码 / 判据 / 基线哈希与入库封印一致 | `0`，0.4 s |
| `check-release-provenance.mjs` | 这个 tag 指的提交，backend / frontend / ui-headless 三条都 green 过 | `0`，1 s（要 network；`checks: read`） |

自检占大头（约 50 s：每一项各起一次 node 进程的钱，标签一天推一次，不值得为它优化），其余五个静态脚本合计不到 3 s。这六步里前五步**不需要 `npm ci`**——在一份没有 `node_modules` 的裸克隆里逐个实测过（`selftest` 0 / 约 50 s、`registry` 0 / 0.2 s、`docs` 0 / 1.8 s、`gates` 0 / 0.1 s、`seal --portable` 0 / 0.5 s；秒数看当次输出）。放在 `guard` 而不是 `build` 是有意的：`build` 是矩阵、要跑 15 分钟，`guard` 失败时三个平台一个都还没开始编译——**贵的门放在便宜的门后面**。

### 第六步为什么必须联网

上面五步证明的是「**这个提交自己是自洽的**」，证明不了「**这个提交被量过**」。几何判据在报告里，而报告和 `samples/` 都是 gitignore 的——干净克隆里、CI 里、别人的机器上都没有。所以 `preview-seal.json` 只能封住「源码 / 判据 / 基线三者的哈希」，它没法证明有人跑过探针。

`check-release-provenance.mjs` 换一个来源问同一件事：`GET /repos/<owner>/<repo>/commits/<sha>/check-runs`，要求 `backend` / `frontend` / `ui-headless` 三条都 `completed` 且 `success`。**判不了就算没证**——没有记录、还在跑、红了、取不到（无 token / 404 / 网络断）一律 `19`，不放行。同一作业被重跑多次时取 `id` 最大那次，所以「第一次红、重跑绿」是能发版的（否则红了就只能删 tag 重打）。`smoke` 只印出来不拦：它自己就是冒烟，偶发失败不该挡住发版。

这是个诚实的取舍：它保证「发出去的包对应的提交绿过」，挡不住「把红线先推到 main、再在那个提交上打 tag」——后者得靠分支保护（`require PR` + 四个 required checks）才挡得住，那是仓库设置，不是脚本。

自检缝是 `PROVENANCE_API`：填 `http(s)` 才真发请求，填路径就当本地 JSON 读，所以「三条都绿 / 重跑取最大 / 少一条 / 还在跑 / 形态不对 / 取不到 / 没有 repo 与 sha」七条判定逻辑能被自检在离线状态下全测一遍（自检里的 7 项）。

`build` / `build-macos` / `release` / `attach-macos` 四个作业也登记进 `release-gates`，但没有加新判据：`build*` 里那两条 `check-version.mjs --binary` 要等安装包出来才能跑，`release` / `attach-macos` 里全是产物搬运与清单重算。登记它们的用意只是「这条流水线有几处 `node scripts/` 是承诺的一部分，改了要留一句理由」——数进去 19 步，删一步就 `16`。

macOS 自 2026-12-24 起单独成作业（`build-macos`，`continue-on-error`）：v1.6.8 / v1.6.9 / v1.6.10 连续三次都是两平台与判据全绿、只被 arm64 跑道取消拖死，`release` 原来 `needs` 三平台矩阵，于是三个版本一个资产都没发出。现在 `release` 只 `needs` `[build, ui-gate]`，清单用 `--partial`（缺席平台写进 `skipped`，半成品照旧红），macOS 真跑绿了由 `attach-macos` 把 dmg 补进同一条 Release 并重算清单与校验和；`attach-macos` 只在 `build-macos` 结论为 success 时执行，取消就什么都不做。`workflow_dispatch` 传 tag 可以在跑道恢复后单独补 macOS（`macos_only`），给历史上没能发出来的版本补账。

`ui-gate` 是唯一带浏览器的一道：它跑 `setup-ui-check.mjs`（引导页三场景的结构断言，居中对齐、按钮不溢出、弹窗关闭无残留）。没有并进 `guard`，是因为 `guard` 的定位是「秒级、只读文件、不启浏览器」——把 `npm ci` + `vite build` + 浏览器下载塞进去，三个平台的构建启动要一起等它。`ui-gate` 与 `build` 并行，`release` 同时 `needs` 两者，所以它红等于这一版不发：出包绿只证明编得过，证不了点击落点是对的。

```
node scripts/check-preview-gates.mjs                         # 0 / 16
node scripts/check-preview-gates.mjs --write --note "理由"    # 改完清单/CI/发版后盖新快照
```

反证实测（改的是真实仓库里的 `release.yml`，不是自检夹具）：删掉 `guard` 里封印那一步的两行 → `16`，并同时点名三处——`登记簿 7 步 / 实际 6 步`、`release.yml/guard 第 7 道：登记簿有「preview-seal.mjs --portable」，release.yml 里没有`、`判据缩水：releaseSteps.guard 从 7 降到 6`（那是加第六步之前的数；现在拿掉第 8 道，四处同时点名：`登记簿 8 步 / 实际 7 步`、`第 8 道：登记簿有「check-release-provenance.mjs」，release.yml 里没有`、`与快照不符：快照有…`、`判据缩水：releaseSteps.guard 从 8 降到 7`）；把文件按字节与 `LastWriteTimeUtc` 还原 → `0`。

`release.yml` 的解析与 `ci.yml` 有一处不一样，别照抄：发版步骤大量用多行 `run: |` 块，`node scripts/…` 是块内单独一行（还带变量与 `case` 分支），所以扫描按「去掉 `run:` 前缀后的行首」判，而不是 `run: node …` 一行。`build` 是矩阵，同一条命令因 `BIN` / `GBIN` 出现两次——出现了两次就记两条，自检里专门喂了一份「多行块」夹具来锁这个差异。


## 三补二、封印：让 `--no-verify` 也绕不过去

前面所有门都挂在客户端钩子上，所以一直有个明摆的洞：**`git push --no-verify` 一次就把九道全跳过（现在是十二道，见三补三 / 三补四 / 三补五）**，而 CI 又判不了 `--gate`（`samples/` 是 gitignore 的，CI 里没有报告）。

`preview-seal.json`（仓库根，入库）补这个洞。它只记**可跨机复现的哈希**，不记任何几何数值：

| 字段 | 是什么 | 变了意味着 |
| --- | --- | --- |
| `yardstick` | 尺子指纹（探针 / 注册表 / 清单 / 基线内容哈希，同结构戳） | 判据换了，旧结论不能再说话 |
| `baseline` | 基线内容 sha256 | accept / update 之后必须重封 |
| `inputs` | 会进 dist 的文件（个数见本页 overview 块的 `inputs`）的**内容** sha256 + 逐个清单 | 界面输入改了却没重测重封 |
| `reports` | 两段报告的 generatedAt / judgeStamp / 行数 / 内容 sha256 | 报告重采或重判过，封印没跟上 |
| 换行符 | 所有内容哈希先把 CRLF 归一成 LF 再算（换行是检出的产物，不是代码的内容） |

```
node scripts/preview-seal.mjs --write      # 两段 --judge 之后盖章（本机）
node scripts/preview-seal.mjs             # 全量：哈希 + 报告都在、且还是封的那一份
node scripts/preview-seal.mjs --portable  # 只判哈希（CI 用：CI 没有 samples/）
```

为什么用**内容哈希**而不是 mtime：mtime 过不了 `git clone`（检出时间全变），而内容哈希在别人的机器上算出来一模一样。这是它能进 CI 的唯一前提。

`--write` 有前置条件，不是「随便盖」：两段报告都得在、都得有 `judgeStamp`、页面报错为 0、且没有 `envForced`（强制放过环境差异的报告不许盖章，和 `--gate` / `--judge` 同一条规矩）。

封印还有一道「来历」校验（退出码 `15`）：`head` 必须**是当前 HEAD 的祖先**。哈希那关拦不住「把别的分支的封印 merge / revert 回来当新的用」（有人把源码一起回退时哈希全对），这道能。浅克隆里那个提交对象不在本地（CI 的 `checkout` 默认 `depth 1`），判不了就**跳过而不是判红**——上一轮刚被这种假红咬过。

封印里还有 `head`（封的时候的提交号）：它随下一次提交一起入库，所以总指向前一个提交——它回答的是「盖章那一刻这版是怎么验的」，不是「现在这版验过了」。分工是这样的：**本机 pre-push 跑全量封印**（连报告一起核，`--no-verify` 想推就先过这道，否则得手动跳过）；**CI 两个 job 跑 `--portable`**（只核源码 / 判据 / 基线哈希）——所以就算有人跳过钩子，PR 上也会因为「源码变了但封印没重写」而红。封印不放进 `scripts/`：那个目录下所有 `preview-*.(cjs|mjs|json)` 都算判据，封印进去就会变成「写封印 → 判据变旧 → 要重判 → 报告变 → 又要重写封印」的死循环。



## 三补、「报告够不够新」比的是哪些文件

`gate=3` / `gate=4` 背后是 `sourceStamps()`：它拿「会进 dist 的输入」的最大 mtime 去比报告和 dist。这个集合原先手写在探针里，漏了 `public/**` 和 `package-lock.json` —— 改一张 public 里的图，dist 换了、stamp 不动、gate 说「报告比源码新」，于是全绿推上去一个谁都没量过的界面。**漏输入的表现不是红，是假绿**，所以它现在按「怎么进 dist」派生（`scripts/preview-inputs.cjs`），分两层：

- **目录约定**：`src/**`（全部）、`public/**`（存在才收）；根目录 `index.html`、`package.json`、`package-lock.json`、`*.config.{ts,js,mjs,cjs}`、`tsconfig*.json`
- **真实引用图**：从 `index.html` 的 `src`/`href` 与 `src/**` 的 `from` / `import` / `import()` / `require()` / `url()` 解析相对路径，落在仓库内、又不在 `src`/`public` 下的文件一并收进来。典型漏网：logo 放在 `assets/` 再 `import "../assets/logo.svg"` —— 它进 dist，却不在任何目录约定里
- 两边都不收：`src-tauri`、`tests`、`scripts`、`samples`、`node_modules`、外链、`data:`、日志、md

`check-preview-inputs` 做两件事：根目录出现一个「像构建输入」（js/ts/json/html/css/图片/字体）却既没被收进集合、也没在 `EXCLUDED` 里写理由的文件，就 `inputs=9` 并打文件名；通过时打印「目录约定 N + 引用图 M」，把补进来的每一条按 `assets/logo.svg ← src/components/Header.tsx` 列出来。加输入时改的是派生规则，不是往枚举里补一行。

## 四、红了按这个顺序修

1. **`registry=6`** → 先修登记。新卡要三样齐：根节点 `data-pv`、`preview-cards.json` 登记、至少一条采集行。
2. **`structure=8`** → 跑 `npm run verify:preview:structure`（两段，约 4 分钟）。它只证结构，不写报告。
3. **`default=3` / `skins=3`** → 先问「界面动了没有」。动了就重测；没动、只改了 `scripts/preview-*` 就 `judge`。**别直接 accept**——accept 会把「按旧尺子量的」这份报告升成基线。
4. **`=4`** → `npm run build`，然后重测（或 `verify:preview:all`）。
5. **`=1`** → 逐条看漂移清单，确认每条都是自己改的，再 `accept`。看不明白的一条都不要接受。
6. **`=7`** → 不是 bug，是「这份数跟那份基线不是一回事」。回基线那台机器，或在本机重建基线。
7. **`=2`** → 没有报告：`npm run build && npm run verify:preview:all`。
8. **`inputs=9`** → 根目录多了个会进 dist 的东西：加进 `preview-inputs.cjs` 的派生规则，或进 `EXCLUDED` 写清为什么不进 dist。

## 五、CI 跑什么

| 作业 | 内容 | 断得住 | 断不住 |
| --- | --- | --- | --- |
| frontend（ubuntu） | `check:colors`（在 build 里）→ 门禁清单对账 → 静态注册表 → 输入覆盖 → 基线留痕 → build | 颜色字面量、登记对齐、输入漏收、留痕缺失、类型、构建 | 任何渲染结果 |
| ui-headless（windows） | 同上 + 封印 `--portable` + 面板持久化 + `--structure` 两段 | 卡真的渲染了、行不多不少、无报错、封印没过期 | 几何数值 |
| 本机 pre-push | 清单 → 钩子实体 → selftest → registry → inputs → baseline → docs → Rust 格式/裁剪 → 封印 → structure 戳 → gate ×2 | 全部（含几何，但只在本机环境内） | 换机器后的几何 |
| 发版 `guard`（`release.yml`：`v*` 标签） | 版本规则自测 → tag 与版本文件一致 → selftest → registry → docs → 清单对账 → 封印 `--portable` → 发版来历（三条作业绿过没有） | 「这个 tag 指的提交判据自洽，且被 CI 量过」 | 安装包本身对不对（那是 `build` 的事，且 `--no-verify` 早就跳过了本机那十二道） |
| 预览冒烟（`smoke.yml`：手动 + 门禁脚本改动的 push） | `preview-smoke.mjs`：clone → `npm ci` → build → 六道静态 + 封印 `--portable` → gate=2 → structure=8 → 钩子 100755 | 「新机器上装得起来、跑得动」 | 几何数值 |

几何数值跨机不可比（字体与 Chrome 版本不同），要跨机比就得先自托管字体并钉浏览器版本——那是另一件事，别在 CI 里放宽容差去凑。

## 六、两条铁律

- **改了判据（尺子）→ 必须重判或重测**，否则旧报告是在替新尺子说话。
- **改了界面 → 必须重测**，`accept` 不能代替重测：它接受的是「这份报告」，不是「这个界面」。

### 接受漂移也要留痕

`--accept` 是整条链上最软的出口：它能把任何一次漂移一条命令变成新基线，`gate` 立刻全绿。如果接受不留痕，前面几道门等于白立。

所以 `--accept` / `--update` 现在会往基线里写一条 `history`：`at`（时间）、`mode`、`via`（accept / update）、`head`（当时提交）、`env`（平台 / Chrome 大版本 / node）、`changeCount` 与 `changes`（`初始.mid[0]: 1200 → 1201` 这样的逐条）。**基线是入库文件，这条记录会随 PR 一起被看到。**

`check-preview-baseline` 0 ms 校验这份留痕没被绕过：`version ≥ 2`、history 1–20 条、按时间升序、`updatedAt` 等于最后一条、`changeCount > 0` 时 `changes` 不能为空、`via` 只能是 accept / update。手把 `history` 改成 `[]` → `baseline=11`。

### 强制忽略环境戳也要留痕

`PROBE_ALLOW_ENV_MISMATCH=1` 和 `--accept` 是同一类出口：一个环境变量就能把「不同机器不可比」变成可比，而且它连基线都不改，什么都不留。现在它按同一套规矩办：

- 采集时这个开关真的放过差异 → 报告写 `envForced: true` 与 `envAllowedDiff`（平台 / Chrome / dpr / 视口 / 字体度量各差在哪），并打印一行；
- `--gate` / `--judge` 读到 `envForced` 的报告，**不会直接放行**：要么回同环境重测，要么这次也明确再按一次 `PROBE_ALLOW_ENV_MISMATCH=1`（同一个键按两次，中间那一步才看得出是「我知道」）；
- `--accept` 把这份报告收成基线时，history 那条也带 `envForced` / `envDiff`，`check-preview-baseline` 校验「标了 true 就得写清放过了哪些差异」。

### 门禁自己也得被验

前面几道都只在「对着真仓库跑」时被验证过，而它们坏掉的样子和「一切正常」完全一样——永远绿。`selftest-preview-gates.mjs` 因此造一套假输入（假根目录、假结构戳、假 README），断言每个检查对好输入给 0、对坏输入给各自那道码：

| 被验的检查 | 好输入 | 坏输入 |
| --- | --- | --- |
| registry | 卡与源码对齐 → 0 | 源码少 `data-pv` / 多出未登记卡 / 关键档位没写 must / 卡没声明 prefixes / prefixes 指向不存在的命名空间 → 6 |
| baseline | version 2 + history 一条齐全 → 0 | history 被清空 / 说接受了 3 处但 changes 空 / via 写错 / updatedAt 对不上 → 11 |
| inputs | src + 根配置 + 锁文件 + 引用图都收 → 0 | 根目录多一个 `theme.css`（像构建输入却没人收）→ 9；`src` 引 `../assets/mark.svg` 与 `index.html` 引 `/vendor/vendor.js` 被补进来；裸包名 / 缺文件不算 |
| colors | 中性灰 → 0 | 清单声明的新命名空间里有硬编码橙 / 卡没声明 prefixes → 1 |
| structure-check | dist 与指纹都对 → 0 | 尺子变了没重跑 / dist 重建过 / 缺一段 → 8 |
| docs | 块与代码一致 → 0 | 码写错 / 没有块 / README 不存在 → 1 |

它自己也会红：把 `check-preview-docs` 的失败分支改成永远 `exit 0`，自检当场报 3 / 29 不符。这道必须排在其余几道**前面**——它坏掉时，后面六道会一起变成假绿。

## 七、当前规模

下面这段的数字由紧随的机器块给出，`check-preview-docs` 每次推都对账一遍；人读的部分只讲怎么读，不再抄数。

<!-- overview
cards: 24
key-lines: 46
must-lines: 146
list-version: 9
inputs: 80
structure-default: 175
structure-skins: 187
hooks: 28
-->

- `cards` / `key-lines` / `must-lines` / `list-version` 来自 `scripts/preview-cards.json`——注册表门禁同时保证卡与源码双向对齐，所以这几个数就是「现在真有多少」。
- `inputs` 是会进 dist 的文件数，`structure-default` / `structure-skins` 是两段报告的行数；两者随 `preview-seal.json` 走，界面输入或判据变了却没重测重封，封印门会先红。
- `hooks` 是 pre-push 实际跑的道数（`^node scripts/` 的行数）：少一道，`check-preview-gates` 就会点名。

自检项数、CI 步数、发版步数、两段耗时这类「跑一次才知道」的量不写在这里——写一次就多一个漂移点，读数看当次输出（自检末行、`guard` 日志、`ship` 结尾）。
