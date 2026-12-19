# Transmutio 交接文档（HANDOVER）

> 核查时间：2026-11-23（Asia/Shanghai）
> 核查方式：只读检查本地仓库、git 历史、GitHub Actions 运行记录与构建产物报告；未修改业务代码、未提交。
> 适用对象：接手维护 Transmutio 的开发者。

## 路径核对（先读这一条）

任务里给出的 `D:\Users\Tyler Zhang\Documents\Trae-CN\temp_20261115_09` **不是** Transmutio 的仓库根：

- 该目录没有 `.git`、没有 `package.json`，只有界面整改用的对照页（`transmutio-batch-*.html`）、对齐清单、诊断脚本与截图。
- 真正的应用仓库在：`D:\Users\Tyler Zhang\Documents\Trae-CN\Transmutio\transmutio`
- git remote：`https://github.com/yunyu697/transmutio.git`
- 目录名、npm 包名（`@transmutio/*`）、Cargo `package`/`lib` 名、环境变量（`TRANSMUTIO_*`）均已统一为 transmutio；产品名、安装包名、窗口标题为 `Transmutio`（2026-12-02 全量改名，旧版兼容链路已移除）。
- 本文档写在真实仓库根 `transmutio\HANDOVER.md`，替换 2026-11-13 的旧版（旧版停在 v1.3.2）。

---

## 0. 一页速览

| 项 | 现状 |
| --- | --- |
| 产品 | Transmutio，跨平台多媒体批量转换桌面应用（Windows / macOS / Linux） |
| 仓库 | `github.com/yunyu697/transmutio`，默认分支 `main` |
| 技术栈 | Tauri 2 + React 19 + TypeScript 5.9 + Vite 7；Rust 后端；FFmpeg 外部子进程 |
| 当前版本 | **1.4.0**（`package.json` 单一版本源） |
| HEAD | `e19e999`（2026-11-16，`chore(ci): 对齐队列条高度与品牌圆角的过时断言，补 rustfmt`） |
| v1.4.0 tag | `beb5c8e`；HEAD 比 tag 多 1 个 CI 修复提交 |
| 工作区 | 干净，`main` 与 `origin/main` 同步 |
| 最近 Release | v1.4.0，2026-11-15 19:50 UTC，**23 个资产**，非预发布 |
| 最近 CI | run `43753750685` success（2026-11-15） |
| 最近 Release 流水线 | run `43753053469` success（2026-11-15） |
| 发布方式 | 唯一路径：推送 `v*` tag → GitHub Actions 三平台构建 → 自动建 Release |
| 分发物 | LGPL / GPL 两个变体 × MSI / NSIS / DMG / deb / AppImage，外加 `.sig`、`latest*.json`、`SHA256SUMS` |

---

## 1. 项目是做什么的

Transmutio 是一个**本地运行的批量转码工具**，把视频、音频、图片、图片序列在常见格式之间转换。核心卖点：

- 硬件编码优先（NVENC / AMF / QSV / VideoToolbox 等），硬编不可用时自动回退软编，并如实告知原因。
- 视频：转码、压缩、旋转/裁剪（含任意矩形框选）、合并、混流、转 GIF、变速（保持音高）、图片/文字水印、内嵌/烧录字幕、音量增益、按时间点分割。
- 音频：MP3 / AAC(m4a) / FLAC / WAV / OGG-Vorbis / Opus 转码，合并、截取、混音、EBU R128 标准化、相对增益。
- 图片：批量转换（JPG/PNG/WebP/BMP/TIFF）、缩放、裁剪、拼图、水印、目标大小/固定质量压缩、多图转 GIF、EXIF 写入、转 AVIF。
- 序列：图片序列 ↔ 视频。
- 任务：4 槽并发、进度、取消（杀子进程）、失败重试、命名模板、冲突策略、批次完成后动作。
- 更新：设置页「诊断与更新」，多源回退、断点续传、大小 + SHA-256 + minisign 签名校验，校验失败 fail-closed。
- 首次启动引导：找不到 FFmpeg 或 FFmpeg 许可不匹配时，引导用户下载/选择 LGPL（或 GPL 变体对应）构建。

**明确不做 / 已下线**：PDF 全部能力（合并/拆分/转图片/转文本）、Office 互转、光盘/DVD/ISO、批量改名/校验/截图等工具集。界面不再保留这些入口。

**双发行变体**（同一份源码、编译期注入，不是代码分叉）：

| 变体 | 配置 | Cargo feature | 产品名 / identifier | FFmpeg 许可 |
| --- | --- | --- | --- | --- |
| LGPL（默认） | `src-tauri/tauri.conf.json` | 无 | `Transmutio` / `app.transmutio.desktop` | 只接受 LGPL 构建，发布版编译期拒绝 GPL |
| GPL | `src-tauri/tauri.gpl.conf.json`（overlay） | `gpl` | `Transmutio GPL` / `app.transmutio.desktop.gpl` | 只接受 GPL 构建，可用 libx264/libx265 |

应用代码本身是 **MIT**；「LGPL/GPL 版」指的是随包接受的 FFmpeg 构建许可，不是应用代码双许可。FFmpeg **不随安装包分发**。

---

## 2. 仓库位置与目录结构

### 2.1 目录树（只列接手需要知道的）

```
transmutio/                      # 仓库根（远程名为 transmutio）
├─ .github/workflows/
│  ├─ ci.yml                      # push main / PR：前端 + Rust + 无头 UI
│  └─ release.yml                 # push v* tag：版本闸门 + 三平台出包 + 建 Release
├─ packages/                      # 可复用基础层（npm workspaces）
│  ├─ design-tokens/              # 设计令牌、主题、格式化
│  ├─ i18n/                       # 多语言骨架（zh-CN 完整，en-US 骨架）
│  ├─ settings/                   # 设置存储（StorageAdapter 可替换）
│  ├─ task-queue/                 # 任务队列抽象（TaskTransport 可替换）
│  ├─ telemetry/                  # 日志缓冲 + 崩溃上报
│  └─ updater/                    # 更新接口（包内仅 Null 适配器；实现在 src-tauri）
├─ src/                           # React 界面
│  ├─ components/                 # FileTable / SideNav / TaskCenter / SetupWizard / SettingsSheet / UpdatePanel / PresetBar / MethodGrid / BrandMark / Icon / ContextMenu / FileDialogs
│  ├─ panels/                     # Video / Audio / Image / Composite / Advanced / shared
│  ├─ lib/                        # api、formats、settings、storage、panelPrefs、presetPrefs、presets、rateTiers、speed、subtitle、watermark、fileQueue/Clipboard/DropTarget/Selection、tauriTransport、telemetry
│  ├─ styles/                     # design-system-tokens.css
│  ├─ App.tsx / catalog.ts        # 应用壳、方法目录
│  └─ styles.css                  # 主样式表
├─ src-tauri/                     # Rust 后端
│  ├─ src/                        # 见 §2.2
│  ├─ src/bin/                    # dev-tools 检查程序（默认不进安装包）
│  ├─ resources/                  # FFmpeg 落位目录、许可文本、tools-manifest.json
│  ├─ icons/                      # 全平台图标（含 NSIS installer 图标）
│  ├─ entitlements/               # macOS entitlements
│  ├─ capabilities/               # Tauri v2 权限能力
│  ├─ tauri.conf.json             # LGPL 主配置
│  ├─ tauri.gpl.conf.json         # GPL overlay
│  ├─ updater.pub                 # 更新器 minisign 公钥（只提交公钥）
│  ├─ Cargo.toml / Cargo.lock
├─ scripts/                       # 构建、版本、签名、验证脚本（22 个）
├─ tests/file-list.test.mjs       # 文件列表纯逻辑单测
├─ release-notes/v*.md            # 每个版本的发布说明（CI 强制要求存在）
├─ README.md                      # 功能、环境、构建、验证、限制的总入口
├─ MVP-完成度与验证.md             # 逐项完成度与证据台账
├─ FEATURE-GAP.md                 # 对标产品的功能差距对账
├─ GPU-能力矩阵.md                 # 硬编硬解矩阵与证据分级
├─ LICENSING.md                   # 许可策略与双变体边界
├─ UPDATER.md                     # 更新通道方案与密钥约定
├─ RENAME-PLAN.md                 # FormatForge → Transmutio 改名方案（历史记录）
├─ CONTRIBUTING.md                # 项目约定（后台执行、无 GUI 等）
└─ HANDOVER.md                    # 本文
```

以下目录是生成物，**不入库**：`node_modules/`、`dist/`、`src-tauri/target/`、`dist-artifacts/`、`samples/`（除 `.gitkeep`）、`*.log`。

### 2.2 Rust 模块职责（`src-tauri/src/`）

| 模块 | 作用 |
| --- | --- |
| `main.rs` / `lib.rs` | 应用启动、Tauri builder、命令注册 |
| `jobs.rs` | 任务队列、4 槽调度、取消、重试、进度事件 |
| `args.rs` | 把面板参数翻译成 FFmpeg 参数（大量单测） |
| `containers.rs` | 容器/编码器兼容矩阵的**后端唯一事实来源** |
| `probe.rs` | `ffmpeg -encoders`、试编、能力探测 |
| `tools.rs` | FFmpeg/FFprobe 路径解析与版本/构建信息 |
| `setup.rs` / `download.rs` | 首次启动引导、清单下载、SHA-256 校验、落位 |
| `preset.rs` | 预设导入导出与命名预设 |
| `file_ops.rs` / `after.rs` | 不覆盖的原子发布、临时文件、批次后动作 |
| `compress.rs` / `avif.rs` / `exif_write.rs` | 图片压缩、AVIF 编码、EXIF 写入 |
| `device_presets.rs` | iPhone/iPad/Android/PSP 等设备模板 |
| `flavor.rs` / `flavor_check.rs` | 许可变体策略与检查 |
| `updater.rs` | 更新检查、下载、校验、安装 |
| `headless.rs` / `setup_check.rs` | 无窗口检查程序 |
| `window_chrome.rs` | 窗口外观相关 |

前端 `src/lib/formats.ts` 与后端 `containers.rs` 是**同构清单**，由 `npm run verify:formats` 断言一致。

---

## 3. 技术栈与关键设计约束

- **Tauri 2**（`tauri`/`tauri-build` 2.x）、React 19、TypeScript 5.9、Vite 7、Rust edition 2021（`rust-version = 1.77`）。
- **两个独立轴**：`data-theme`（light/dark）× `data-palette`（graphite/ocean/amber/forest）。品牌资源只跟明暗切换，绝不跟配色（不做 8 套图标）。
- **首帧**：`index.html` 内联脚本只写 `data-theme`/`data-palette`/底色；主界面用 `bootDone` 门闩控制显隐。禁止用延时窗口掩盖闪烁。
- **侧栏**：展开 `--ds-layout-sidebar-lg`（240px）/ 折叠 64px；开关只有顶栏左上角那一个 `.top .ibtn`（两态只换 `aria-label` / `aria-pressed`，坐标恒定 @8,12），侧栏底部不再有第二个入口。
- **令牌体系**：颜色只引用 `--ds-color-*` 语义槽；字号角色（11 说明 / 12 正文 / 14 卡片标题 / 20 页标题）；控件高档 28、行高 32；`npm run tokens:check` 是门禁。
- **存储键**：只读写 `transmutio:*`。禁止重新引入 `transmutio:*` 迁移；旧键不读、不迁移、不删除。`1.1.0` 起一次性清理两个历史键，标记位 `transmutio:cleanup:v2`。
- **预设**：按方法存 `transmutio:presets:v1`，不含绝对路径与凭据，启动载入上次使用项。
- **码控**：视频码控/音频码率不得出现「默认」选项；CRF 固定五档；历史 `mode=default` 读回映射到最接近的合法项。
- **LGPL 发布版**隐藏「允许 GPL」开关（编译期固定拒绝），仅 debug 构建可临时放行。
- **界面文案必须与行为一致**：做不了就移除入口，不允许空壳选项。
- **后台执行约定**：构建/测试/验证一律后台跑并写日志；不要为了验证弹可见窗口、抢焦点或接管键鼠（详见 `CONTRIBUTING.md`）。

---

## 4. 本地开发、构建与测试

### 4.1 环境要求（README 记录的本机实测版本）

- Node.js ≥ 20（实测 v26.13.0）、npm ≥ 10（实测 11.20.0）。
- Rust stable（实测 rustc/cargo 1.99.1）+ 平台工具链：
  - Windows：Visual Studio Build Tools（C++/link.exe）+ WebView2 Runtime。
  - macOS：Xcode Command Line Tools。
  - Linux：`libwebkit2gtk-4.1-dev`、`libappindicator3-dev`、`librsvg2-dev`、`patchelf` 等。
- FFmpeg：**仓库不带二进制**，必须自行准备（见 §4.4）。

### 4.2 安装与开发

```powershell
npm install            # 或 npm ci（CI/干净环境）
npm run dev            # 只起 Vite（默认 1420），无 Tauri 窗口
npm run app:dev        # tauri dev，会启动可见窗口（前台操作，先征得同意）
```

> 本仓库的长期约定：GUI 启动属于前台操作；自动化验证优先用后台/无头命令。

### 4.3 构建

```powershell
npm run build                              # tsc --noEmit && vite build → dist/
npm run test:rust                          # cargo test
npx tauri build --debug --no-bundle        # 调试后端，产物 src-tauri/target/debug/transmutio.exe

npm run build:lgpl                         # 发布变体（默认）
npm run build:gpl                          # GPL 变体
npm run check:bundle                       # 解包检查合规物（NSIS 用 7z，MSI 用 dark.exe）
```

- `build:lgpl|build:gpl` 内部会先跑 `version:sync`，再按变体构建，最后把安装包收集到 `dist-artifacts/<flavor>/`，并把产物名/大小/SHA-256 写入 `samples/build-<flavor>.json`。
- 两个变体共享 `src-tauri/target`，脚本会在构建前清理上一轮安装包，避免互相污染。
- `npm run tauri build` 始终构建 LGPL，避免误发 GPL 包。
- `build.rs` 必须调用 `tauri_build::build()`；少了它 release exe 缺 manifest/图标/版本资源，启动会报「无法找到入口」（`0xC0000139`）。
- `jobs::start_scheduler` 是 `async fn`，必须在 Tokio 运行时里 spawn；在同步 `setup` 里直接调用会 panic，release 下表现为启动闪退（`0xC0000409`）。

### 4.4 FFmpeg 准备

- 解析顺序：设置页路径 → `FFMPEG_PATH` / `FFPROBE_PATH` → 应用目录（含 macOS `Contents/Resources`）→ 资源目录 → 系统 `PATH`；也兼容 Tauri sidecar 命名。
- 引导页支持按内置清单下载（`src-tauri/resources/tools-manifest.json`，内置字节数与 SHA-256，镜像只换传输通道），也支持手动选择本地文件。
- 自动下载当前只覆盖 **Windows x64** 的 BtbN LGPL/GPL 固定构建；macOS/Linux 无可固定哈希的官方包，引导页只给手动/包管理器方案。
- 开发机上的 gyan.dev full 构建是 **GPL**，只能用于验证，不能打包分发。
- 分发前执行：`npm run check:ffmpeg-license`。

### 4.5 测试与验证矩阵

| 命令 | 驱动对象 | 证据层级 | 能否在 CI 默认 runner 跑 |
| --- | --- | --- | --- |
| `npm run build` | tsc + Vite | 类型/构建 | 能 |
| `npm run version:test` | 版本规则反例 | 规则自测（18/18） | 能 |
| `npm run version:check` | 版本文件/tag/产物 | 一致性闸门 | 能（浅克隆加 `--skip-alpha-sequence`） |
| `npm run verify:formats` | `formats.ts` / 面板源码 | 清单完整性静态断言（30/30） | 能 |
| `npm run verify:ui` | `dist/` + headless Edge + IPC mock | UI 层（39/39） | 能（本机） |
| `node scripts/panel-persist-check.mjs` | headless | 面板持久化 / 旧前缀零访问（22/22） | 能（windows-latest） |
| `npm run test:list` | 纯逻辑 | 文件列表（24/24） | 能 |
| `npm run test:rust` | Rust 单测 | 变体/文件安全/格式矩阵（**CI 实测 172 passed**） | 能 |
| `npm run verify:core` | 应用同一份任务核心 + 真实 FFmpeg | 真实核心链路（40/40） | 需真实 FFmpeg |
| `npm run verify:setup` | 应用同一份落位逻辑 + 真实 FFmpeg | 引导落位（12/12） | 需真实 FFmpeg |
| `npm run verify:flavor:lgpl|gpl` | 两种 feature 编译 + 真实转码 | 变体策略（7/7） | 需真实 FFmpeg |
| `npm run verify` | 独立配方脚本 + 系统 FFmpeg | 参数配方 + 真实转码（24/24） | 需真实 FFmpeg |
| `npm run verify:real` | 真实 release 产物 + 真实 WebView2 窗口 | 真机验收（含启动首帧采样；项数口径见 README，不进 CI） | 不能 |
| `npm run verify:app` | 真实应用进程 + CDP | 应用级 E2E（会开窗口，默认拒绝，需 `TRANSMUTIO_ALLOW_GUI_E2E=1`） | 不能 |
| `npm run verify:theme` | 4 配色 × 明暗 | 对比度（72/72） | 能 |
| `npm run check:bundle` | 真实安装包解包 | 合规物（36/36） | 能（需 7z/dark.exe） |

报告落在 `samples/*.json`，均不入库。

`verify:real` 注意：
- 需要本机 LGPL FFmpeg（`VERIFY_FFMPEG` 或 `samples/_dl` 下自动查找）。
- 启动前必须 `taskkill /IM Transmutio.exe /F` 清场；单实例机制会让第二个进程转发退出、CDP 端口不开。

---

## 5. 发版流程

### 5.1 单一版本源与注入点

唯一可手改版本的地方是 **`package.json` 的 `version`**。`npm run version:sync`（`scripts/version-sync.mjs`）把它注入：

1. `src-tauri/tauri.conf.json` → `version`
2. `src-tauri/tauri.gpl.conf.json` → `version`
3. `src-tauri/Cargo.toml` → `package.version`
4. `package-lock.json` → 顶层 `version` 与 `packages[""].version`
5. alpha 版本额外写 `bundle.windows.wix.version = <major>.<minor>.<patch>.<序号>`；正式版删除该键（WiX 只接受数字型预发布标识）。

`scripts/build-flavor.mjs` 在每次构建前自动调用 `version-sync`，注入失败即中止，不产出错版本包。

### 5.2 `version:check` 校验什么

`scripts/check-version.mjs`：

- `package.json` / `tauri.conf.json` / `tauri.gpl.conf.json` / `Cargo.toml` 四处版本一致。
- alpha 的 MSI 版本必须是 `<base>.<序号>`；正式版不得保留 `wix.version`。
- 段位规则：除第一段外每段 ≤ 10（`0.11.0` 直接失败）。
- alpha 序号：正数、无前导零、相对历史 tag 单调递增（`alpha9 < alpha10`）。
- `--tag vX.Y.Z` 必须与版本文件一致。
- `--binary <path>` 额外校验产物 `--version` 与版本文件一致。
- 浅克隆场景用 `--skip-alpha-sequence`，序号单调性交给 release 的 `guard` 作业（`fetch-depth: 0`）。

### 5.3 标准发版步骤

1. `npm pkg set version=X.Y.Z` → `npm run version:sync` → `npm run version:check`。
2. 写 `release-notes/vX.Y.Z.md`（CI 会检查该文件存在）。
3. 本地 `npm run build:lgpl`，按需跑 `verify:real`（真机）与其他验证。
4. 提交 `chore(release): X.Y.Z` → 打 tag `vX.Y.Z` → push `main` 与 tag。
5. `release.yml` 自动执行：`guard` → 三平台 `build` → `release`。
6. 发布后核对：资产数 23、关键资产 SHA-256 与 `SHA256SUMS` 对照、静默安装后 `--version` 读回。
7. 等 CI 不要用 `gh run watch --exit-status`（成功也返回 1）；用 `gh run list --json status,conclusion` 轮询。

### 5.4 发布产物（v1.4.0 实测）

每个变体 5 个安装包：MSI、NSIS `-setup.exe`、DMG（aarch64）、deb、AppImage（amd64）。两个变体共 10 个安装包 + 10 个 `.sig` + `latest.json` + `latest-gpl.json` + `SHA256SUMS` = **23 个资产**。

- 安装包内主程序：`Transmutio.exe` / `Transmutio GPL.exe`（由 `mainBinaryName` 控制）。
- 当前只产出 macOS aarch64（Apple Silicon），没有 x64 DMG。
- Linux 不产出 rpm：RPM 版本号不接受 semver 的 `-alphaN`，与 Tauri 的 semver 要求冲突。

### 5.5 发布纪律

- **不要手工往 Release 上传同名附件**：手工 Release 与工作流并存会产生重复 Release 或覆盖附件。
- **不要删除已发布 tag/Release、不要回退版本号**，除非用户明确要求。
- 发布流水线是唯一发布路径；本地构建只用于验证。

---

## 6. 更新通道、minisign 与双清单

### 6.1 两套完全不同的「签名」

| 用途 | 格式 | 作用 | 现状 |
| --- | --- | --- | --- |
| Tauri updater 签名 | minisign（`.pub` / `.key`） | 更新包完整性/来源校验，客户端安装前强制校验 | 已启用 |
| 代码签名 | Windows Authenticode `.pfx` / Apple Developer ID + 公证 | 消除 SmartScreen / Gatekeeper 警告，证明发布者 | **未做**（无证书） |

更新包签名不等于操作系统信任：没有 Authenticode 的包能通过 updater 校验，但仍会触发 SmartScreen。

### 6.2 密钥在哪、怎么配、由谁保管

- **公钥**：`src-tauri/updater.pub`，已入库（只提交公钥）。客户端用它校验 `.sig`；公钥缺失时按 fail-closed 拒绝安装，没有「跳过校验」开关。
- **私钥**：不入库，生成在**仓库外目录**（`UPDATER.md` 记录的命令是 `npx @tauri-apps/cli@2 signer generate -w <仓库外目录>/transmutio-updater.key`）。私钥文件与密码短语由项目所有者保管，交接时需线下转交或存入团队密码库。
- **CI 配置**：GitHub 仓库 `Settings → Secrets and variables → Actions` 中配置
  - `TAURI_SIGNING_PRIVATE_KEY`
  - `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`
  发布作业通过环境变量读取，`tauri signer sign` 不走命令行参数，避免密钥出现在进程参数与日志里。
- **丢失后果**：私钥丢失后可以重新生成密钥对并替换 `updater.pub`，但**已安装的旧客户端仍持有旧公钥**，会拒绝新签名；这些用户必须手动安装一次带新公钥的版本才能恢复自动更新。因此私钥必须有离线备份。
- `.gitignore` 已排除 `*.key`、`*.pem`、`*.sig`、`transmutio-updater.key*`、`password.txt`、`.tauri-signing/`、`secrets/` 等。仓库当前没有跟踪任何私钥/令牌文件。

> 本文不记录、不复制任何私钥或令牌内容。

### 6.3 双更新清单：`latest.json` / `latest-gpl.json`

由 `scripts/release-manifest.mjs` 在 release 作业里生成：

- `latest.json` → LGPL；`latest-gpl.json` → GPL。
- 平台键：`windows-x86_64`（NSIS `_x64-setup.exe`）、`darwin-aarch64`（`_aarch64.dmg`）、`linux-x86_64`（`_amd64.AppImage`）。
- 每个条目包含 `signature`（同目录 `<资产名>.sig` 的内容）、`url`（GitHub Release 下载地址）、`size`。
- 清单还带 `version`、`notes`（取 `release-notes/v*.md`）、`pub_date`。
- 缺少任一平台安装包或任一 `.sig` 时**直接失败**，不做「未签名照发」的降级。

**重要**：应用内置更新器实际走的是 **GitHub Releases API**，不读 `latest.json`；这两个清单是给外部/标准 Tauri updater 兼容用的。客户端行为：

- 官方源 `https://api.github.com/repos/yunyu697/transmutio/releases?per_page=30`，加多个加速镜像。
- 回退顺序：用户所选镜像 → GitHub 官方 → 其余镜像。
- 变体隔离：LGPL 只匹配 `Transmutio_*`，GPL 只匹配 `Transmutio.GPL_*` / `Transmutio GPL_*`。
- 下载到 `下载目录/.transmutio-update-<资产名>.part`，支持 Range 断点续传、每源重试；失败即删临时文件与 `.sig`。
- 落盘前校验字节数 + SHA-256 + 签名；安装前再校验一次。
- 已下载且校验通过的包持久化在 `<appData>/updates/pending.json`。

### 6.4 平台能力边界（如实）

| 平台 | 能力 |
| --- | --- |
| Windows（NSIS `-setup.exe`） | 检查 + 安装（启动安装器 `/S`，应用退出，装完重启） |
| macOS（`.dmg`） | 检查 + 下载（打开 DMG 让用户拖入「应用程序」，不自行替换） |
| Linux AppImage | 检查 + 安装（替换当前 AppImage 后重启） |
| Linux deb | 检查 + 下载（安装交给包管理器，需要 root） |

### 6.5 更新通道未完成项

- Windows Authenticode / macOS 公证证书（与 updater 签名分开采购）。
- 回滚演练：用旧版本包验证客户端行为（客户端默认不接受降级）。

---

## 7. CI 流水线逐 job

### 7.1 `ci.yml`（push main / pull_request）

| job | runner | 做什么 | 失败是否阻断 |
| --- | --- | --- | --- |
| `frontend` | ubuntu-latest | `npm ci` → `npm run build`（tsc + vite）→ `verify:formats` → `version:test` → `version:check --skip-alpha-sequence` | 阻断 |
| `backend` | ubuntu-latest | 安装 Tauri Linux 依赖 + `ffmpeg` + **`fonts-noto-cjk`**；`cargo fmt --check`（阻断）→ `cargo clippy`（只暴露警告）→ `cargo test`（v1.4.0 实测 172 passed）→ `headless-check` 真实 FFmpeg 无窗口转码（40 PASS / 0 FAIL）→ 上传报告 | fmt/测试阻断；clippy 不阻断 |
| `ui-headless` | windows-latest | `npm ci` → `npm run build` → `panel-persist-check.mjs`（面板持久化 + 旧前缀零访问） | 阻断 |

`ci.yml` 末尾有一条注释：依赖真实 FFmpeg 的 `verify:core` / `p2-check` / flavor 真实转码不在 GitHub 默认 runner 执行（除 backend 里的 headless 冒烟外）。

### 7.2 `release.yml`（push `v*` tag）

| job | runner | 做什么 |
| --- | --- | --- |
| `guard` | ubuntu-latest | `fetch-depth: 0` 拉全量 tag；`version-rules-test`；`check-version --tag $GITHUB_REF_NAME`（含 alpha 单调性） |
| `build` | windows-latest / macos-latest / ubuntu-22.04 矩阵 | `npm ci` → `build:lgpl` → `build:gpl` → 对两个产物跑 `check-version --tag --binary` → 生成本平台 `SHA256SUMS`；macOS 安装 ffmpeg；Linux/macOS 跑无窗口 `headless-check` 冒烟（`continue-on-error: true`）→ 上传安装包与报告 |
| `release` | ubuntu-latest | 下载并合并三平台产物 → 展平（只搬安装包）→ 可选 minisign 签名（配置了私钥 secret 才执行，但缺 `.sig` 会让下一步失败）→ 生成 `latest.json` / `latest-gpl.json` → 合并 `SHA256SUMS` → 确认 `release-notes/<tag>.md` 存在 → `softprops/action-gh-release` 创建/更新 Release |

发布作业的签名逻辑：对 `dist-flat/*.{msi,exe,dmg,deb,AppImage}` 逐个 `npx @tauri-apps/cli@2 signer sign --app-version <ver>`，随后逐个断言 `.sig` 存在；缺一个即失败。

### 7.3 为什么默认 runner 不跑真实 FFmpeg 用例

GitHub 托管 runner 没有项目约定的 LGPL FFmpeg 构建，也无法固定版本/哈希；真跑会引入环境噪声。因此真实转码验证放在本机或自托管 runner，CI 只保留：
- Linux backend 的 `headless-check`（系统 ffmpeg + 中文字体）；
- release 构建里的 Linux/macOS 冒烟（非阻断）。

---

## 8. CI 已知环境相关失败（已核查，不是代码回归）

核查依据：GitHub Actions 运行记录 + 下载的 `core-e2e-*.json` 报告（v1.4.0 Release run `43753053469`）。

| 现象 | 出现位置 | 报告证据 | 性质 | 当前状态 |
| --- | --- | --- | --- | --- |
| **Linux 缺中文字体** | `release.yml` → Linux `build` → 「真实转码冒烟」 | `core-e2e-linux.json`：38 passed / 1 failed；失败项「文字水印：中文 drawtext 真实烧入」，原因「本机缺少中文字体（已查找 … /usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc …）」 | 环境：release runner 没装 `fonts-noto-cjk` | 仍会出现；该步骤 `continue-on-error: true`，不阻断出包 |
| **macOS `Filter not found`** | `release.yml` → macOS `build` → 「真实转码冒烟」 | `core-e2e-macos.json`：39 passed / 1 failed；失败项同为中文 drawtext，原因「Error opening output files: **Filter not found**」；字体本身能找到（PingFang），是 Homebrew ffmpeg 构建缺 `drawtext` 过滤器 | 环境：工具链差异，不是代码回归 | 仍会出现；`continue-on-error: true`，不阻断出包 |
| CI 的 Linux backend 同名用例为何是全绿 | `ci.yml` → `backend` | 该 job 显式 `apt-get install … fonts-noto-cjk`，`headless-check` 40 PASS / 0 FAIL | 说明字体问题是 runner 配置差异 | 保持现状即可 |
| 历史修复 | commit `a45949b`「ci: 让无窗口转码检查在 Linux 上也能找到中文字体」 | 给 `ci.yml` 装中文字体、并让检查程序按多平台字体路径查找 | 环境适配 | 已修复（仅 ci.yml，release.yml 未同步） |
| **1.3.3 Release 失败** | run `43688719044` → `release` job | 失败步骤「确认本版本 Release 说明存在」 | 流程：tag 先推、`release-notes/v1.3.3.md` 后补 | 后续 run `43689977776` 成功；教训：**先写 release notes 再打 tag** |
| **1.4.0 main CI 失败** | run `43753034519` | `frontend` 的格式断言、`backend` 的 `cargo fmt --check`、`ui-headless` 的 panel-persist 同时失败 | 代码/断言过时（队列条高度、品牌圆角） | 已由 `e19e999` 修复；下一次 CI `43753750685` 全绿 |

**判断口径**：看到 release 的 Linux/macOS 冒烟红叉，先看是不是上面两类字体/过滤器问题；它们是非阻断步骤，产物已由构建与 `--version` 校验把关。不要把这两个红叉当成「代码回归」或「不能发版」。

---

## 9. 已知缺口与未验证项

### 9.1 平台与运行时

- macOS / Apple Silicon、Linux **只验证了 CI 能构建安装包，未在真机运行**。VideoToolbox 能力、并发上限、B 帧/10bit 行为均为文档推导。
- `1.4.0` 的界面整改只做了无头浏览器实测（1440×900 DPR 1 + mock 数据）；**拖影手感、滚动惯性、真实 WebView 字体度量、最小窗口拖拽体验未做真实窗口人工走查**。
- 被占用文件的错误提示未完成自动化验证。
- 引导页「复制损坏 → 复核回滚」分支、macOS/Linux 落位未验证。

### 9.2 签名与分发

- Windows Authenticode、macOS Developer ID / 公证**均未做**；安装包可能触发 SmartScreen / Gatekeeper。
- 更新回滚演练未做。
- macOS 只出 aarch64 DMG；Linux 不出 rpm。

### 9.3 功能缺口（README / FEATURE-GAP 已如实列出）

- Delogo（去水印区域）。
- 外挂字幕的播放器式加载/多轨切换（当前只支持内嵌或烧录）。
- 音频混音的逐轨音量推子与试听波形（当前等权混合）。
- emoji 字体回退、多行文字水印。
- 图片编码器没有逐项试编，缺 libwebp 时任务失败并给原因。
- LGPL 构建没有软件 HEVC 编码器；H.264 软件编码取决于构建是否带 libopenh264。
- 界面仅简体中文（en-US 词典是未完成骨架，入口已移除）。

### 9.4 文档 / 命名 / 计数漂移（接手后建议顺手修）

- 内部包名已于 2026-12-02 统一为 `transmutio`：`package.json` 的 `name`、6 个 `@transmutio/*` 工作区包、Cargo `package.name` / `lib.name`、调试产物 `transmutio.exe`、环境变量 `TRANSMUTIO_ALLOW_*`。
- `ci.yml` 注释写「124 条」单测；v1.4.0 CI 实际 **172 passed**；README 写 170。
- `tauri.gpl.conf.json` 的最小窗口仍是 `1080×680`，而 LGPL 已在 1.4.0 改为 `900×600`（F 批只改了 `tauri.conf.json`），两个变体不一致。
- 旧版 `HANDOVER.md` 停在 1.3.2，已由本文替换。
- 工作区 `temp_20261115_09` 的实施方案文档写着「代码已停手」，属于历史状态；实际 A–F 批已全部提交（`6739544`…`f712cde`）。

### 9.5 验证体系边界（不要混称）

- `verify:ui` 是 headless + IPC mock，不代表真实后端。
- `verify:core` 用应用同一份任务核心 + 真实 FFmpeg，但不启窗口。
- `verify:real` 才是真实窗口 + 真实产物；它不进 CI，且需要本机 LGPL FFmpeg。
- 单元测试全绿不等于界面可用；接手后改界面要走真实用户路径复核。

---

## 10. 当前版本与最近提交状态

| 项 | 值 |
| --- | --- |
| `package.json` version | `1.4.0` |
| `tauri.conf.json` / `tauri.gpl.conf.json` / `Cargo.toml` / lock | 均为 `1.4.0` |
| HEAD | `e19e9997c90dd5dcc4dac0017d560087b6e28b55`（2026-11-16 03:39:54 +0800） |
| v1.4.0 tag 指向 | `beb5c8e64768c9d08f32c18c83b0e8aee3d3ff75`（`chore(release): 1.4.0`） |
| 分支状态 | `main...origin/main`，无 ahead/behind，工作区干净 |
| 提交总数 | 82 |
| 最近 Release | `v1.4.0`，published 2026-11-15T19:50:04Z，23 资产，非 prerelease |
| 最近 main CI | `43753750685` success（2026-11-15T19:40:40Z） |
| 最近 Release 流水线 | `43753053469` success（2026-11-15T19:33:06Z） |

最近 9 条提交（新 → 旧）：

```
e19e999 chore(ci): 对齐队列条高度与品牌圆角的过时断言，补 rustfmt
1f01717 fix(copy): 能力边界文案改挂 title，并补回压缩汇总行
beb5c8e chore(release): 1.4.0
f712cde design(scale): 缩放改为折叠优先，最小窗口按实测锁到 900x600
34e2322 feat(keys): 补齐 Space 勾选与 / 聚焦搜索，键位提示按需浮出
4791fd5 design(list): 列表对齐口径统一、图标收成三档
ba759bc design(copy): 主界面说明文字退场，只留状态与悬停提示
348304b design(hierarchy): 标题到首行压到两条横带、无效面积收口
6739544 design(tokens): 令牌与字号收口到角色档
```

> 注意：`e19e999` 是 v1.4.0 发布后的 CI 修复，**不在 v1.4.0 安装包里**；下一个补丁版应包含它。

版本要点：

| 版本 | 要点 |
| --- | --- |
| 1.0.0 | 六项「假功能」修复、音频合并/截取、FEATURE-GAP 对账 |
| 1.1.x | PDF 能力下线、引导页 GPL 提示、Rect 裁剪/设备预设/混音 |
| 1.2.x | 首帧闪烁修复、过渡动画与减少动态效果、v4 设计稿、预设系统 |
| 1.3.0–1.3.2 | 侧栏重组、真机验证脚本入库、crystal-indigo 图标、折叠按钮对齐 |
| 1.3.3 | 文件列表交互补齐、外部拖放路由修复 |
| 1.4.0 | Renomio 界面经验对齐：令牌/字号、层级压缩、文案退场、列表对齐、快捷键、缩放折叠优先（不动转码链路） |

---

## 11. 相关文档索引

### 11.1 仓库内（随代码走）

| 文件 | 作用 |
| --- | --- |
| `README.md` | 项目总入口：能力范围、环境要求、FFmpeg 准备、构建、验证、许可、已知限制、目录结构 |
| `MVP-完成度与验证.md` | 逐项完成度台账（89 项：A 实测 / B 单测 / C 无验证 / D 部分 / E 未做 / N 不做）+ 验证证据与未验证项；改功能前先查这里 |
| `FEATURE-GAP.md` | 对标产品的功能对账（视频/音频/图片/合成等），含优先级、差距与结论；用于排下一轮功能 |
| `GPU-能力矩阵.md` | 各平台硬编硬解路径、运行时探测方式、证据分级（实测/文档/待真机） |
| `LICENSING.md` | 应用 MIT + FFmpeg LGPL/GPL 两层许可、双变体边界、合规要求 |
| `UPDATER.md` | 更新通道设计、密钥约定、清单格式、平台边界、失败降级、启用清单 |
| `RENAME-PLAN.md` | FormatForge → Transmutio 改名方案与执行记录（迁移逻辑已于 alpha12 移除，仅作历史） |
| `CONTRIBUTING.md` | 项目约定：后台执行、无 GUI、日志、提交风格等 |
| `release-notes/v*.md` | 每个版本的发布说明；CI 发布时强制要求当前 tag 对应文件存在 |
| `HANDOVER.md` | 本文 |

### 11.2 工作区 `temp_20261115_09`（不在仓库里，交接时建议一并归档）

| 文件 | 作用 |
| --- | --- |
| `transmutio-alignment-checklist.md` | Renomio 经验对齐清单：9 项做法、Transmutio 现状量化、差距与批次；明确「只借做法，数值取 Transmutio 自己的规范」；含不适用项 |
| `transmutio-batch-a.html` | A 批（令牌 + 字号档收敛 + 拖拽落位回归）前后对照页 |
| `transmutio-batch-b.html` | B 批（层级压缩 / 无效面积 / 短列表收口）前后对照页 |
| `transmutio-batch-c.html` | C 批（主界面说明文案处置）前后对照页 + 处置清单 |
| `transmutio-batch-d.html` | D 批（列表对齐 + 图标占比）前后对照页 |
| `transmutio-batch-e.html` | E 批（快捷键补齐与按需浮出）前后对照页 |
| `transmutio-batch-f.html` | F 批（缩放折叠优先 + 最小窗口实测）前后对照页与验收矩阵 |
| `renomio-transmutio-visual-diagnosis.md` | 两个应用的只读视觉诊断：字号/圆角/控件高/对比度/文案量等实测数据 |
| `transmutio-ui-implementation-plan.md` | 界面规范化实施方案（历史文档，写于「代码已停手」阶段；实际改动已另行走完 A–F 批） |
| `transmutio-scaling-plan.md` | 缩放规则落地方案（对齐 design-system SPEC §1.19） |
| `before-after.html`、`transmutio-before-after.html`、`renomio-*.html`、`*.png` | 更早一轮的前后对照与截图 |
| `_diag/*.mjs` | 无头测量/截图/审计脚本（Playwright 取自 Renomio 仓库），复现对照页数据用 |
| `bench_settle*.mjs` | 拖拽落位/稳定时间基准脚本 |

> 这些对照页是单文件 HTML（截图 base64 内联），双击即开；A–F 每批对应一次独立提交（`design(tokens)` / `design(hierarchy)` / `design(copy)` / `design(list)` / `feat(keys)` / `design(scale)`），每批均**未发版**，最终汇总为 1.4.0。

### 11.3 仓库外的设计规范（继续做 UI 必须拿到）

- 路径：`D:\Users\Tyler Zhang\Documents\Trae-CN\design-system\SPEC.md`
- 相关章节：§1.12–§1.19（语义颜色槽、表面层级、层级压缩、分组、缩放）、§4.2（Transmutio 接入声明：正文 12 / 控件高档 28 / 行高 32 / compact / 侧栏 240）。
- 该文件不在 Transmutio 仓库内；接手 UI 工作前需一并移交，否则无法判断令牌与数值是否合规。

---

## 12. 交接清单（人 / 权限 / 资产）

| 事项 | 在哪 / 怎么配 | 接管人需要做什么 | 当前保管 |
| --- | --- | --- | --- |
| GitHub 仓库权限 | `github.com/yunyu697/transmutio` | 转移仓库或加为 Admin；确认 Actions 启用、分支保护策略 | 仓库所有者账号 `yunyu697` |
| Actions secrets | 仓库 `Settings → Secrets and variables → Actions`：`TAURI_SIGNING_PRIVATE_KEY`、`TAURI_SIGNING_PRIVATE_KEY_PASSWORD` | 交接后核对两项存在；只在仓库设置里读写，勿导出到聊天/文档 | 仓库所有者配置 |
| updater 私钥文件 | 仓库外目录的 `transmutio-updater.key`（生成命令见 `UPDATER.md`） | 离线备份私钥与密码短语；确认 `src-tauri/updater.pub` 与之配对 | 项目所有者 |
| 代码签名证书 | Windows `.pfx` / Apple Developer ID | **当前没有**；需要另行采购/申请；`scripts/sign-windows.ps1` / `scripts/sign-macos.sh` 已有流程，无证书时会打印占位并退出 0（不伪造签名） | 无人持有 |
| 本机 LGPL FFmpeg | `VERIFY_FFMPEG` 或 `samples/_dl/` | 跑 `verify:real` / `verify:setup` / flavor 真实转码前必须准备 | 原开发机 |
| 会话记忆包 | `D:\Users\Tyler Zhang\Documents\Trae-CN\temp_20261104_02\transmutio-handover-memory.zip` | 含 2026-11-06 ~ 11-13 的逐日任务记录与约束来源；按需归档 | 原开发机（不在 git 里） |
| 设计规范 | `Trae-CN\design-system\SPEC.md` | 继续 UI 工作前拿到；A–F 批与后续对齐都以它为准 | 设计系统维护者 |
| 历史安装包 | GitHub Releases（v1.0.0 … v1.4.0） | 不要删除；更新器与回滚演练依赖历史资产 | GitHub Release |
| 发布说明 | `release-notes/` | 新版本必须补 `vX.Y.Z.md`，否则 release job 失败 | 仓库内 |

---

## 13. 踩坑清单（都实际踩过）

- NSIS 静默安装必须 `/S /R`；只给 `/S` 不会自动重启。
- 0.1.0 不支持 `--version`，直接调会弹 GUI；版本探测前先判断支持性。
- GUI 子系统 exe 的 stdout 在 PowerShell 里捕不到，用 `node spawnSync` 捕获。
- PowerShell 不支持 heredoc；多行 commit 用多个 `-m`。
- Node 下 `spawnSync("npx.cmd", ...)` 会 EINVAL；改用 `spawnSync(process.execPath, [tauri.js路径, ...])`。
- `verify:real` 前必须 `taskkill /IM Transmutio.exe /F`；单实例机制会让第二进程转发退出、CDP 端口不开。
- `gh run watch --exit-status` 成功也返回 1；用 `gh run list --json status,conclusion`。
- `build.rs` 必须调用 `tauri_build::build()`，否则 release exe 启动报 `0xC0000139`。
- `jobs::start_scheduler` 必须在 Tokio 运行时里 spawn，否则启动闪退 `0xC0000409`。
- alpha 版本必须先 `version:sync` 生成数字型 `wix.version`；正式版要删掉该键。
- 先写 `release-notes/vX.Y.Z.md` 再打 tag；1.3.3 就是顺序反了导致 release job 失败。
- 命名模板验证 FAIL 常见根因是本地残留文件，先清理再测。
- 不要手工往已存在的 Release 上传同名附件；不要删除已发布 tag/Release。

---

## 附录：常用命令速查

```powershell
# 日常
npm ci
npm run build
npm run test:rust
npm run test:list
npm run verify:formats
npm run verify:ui
npm run tokens:check
npm run version:check

# 版本
npm pkg set version=X.Y.Z
npm run version:sync
npm run version:check
npm run version:test

# 出包（本地验证用）
npm run build:lgpl
npm run build:gpl
npm run check:bundle

# 真机 / 真实 FFmpeg（不进 CI）
npm run verify:core
npm run verify:setup
npm run verify:flavor:lgpl
npm run verify:flavor:gpl
npm run verify:real

# 发布后核对
gh release view vX.Y.Z --repo yunyu697/transmutio --json assets
gh run list --repo yunyu697/transmutio --limit 10
```
