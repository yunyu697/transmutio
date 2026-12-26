#!/usr/bin/env node
/**
 * 构建一个发行变体的可发布产物（默认 = LGPL，必须显式传 gpl）。
 *
 * - 同一份源码：GPL 变体只通过 Cargo feature `gpl` + Tauri 配置 overlay 注入，不复制代码分支。
 * - 构建前先跑 `flavor-report`，记录实际生效的编译期开关（同样的 feature 组合）。
 * - 构建后把安装包从共享的 target 目录复制到 dist-artifacts/<flavor>/，避免两个变体互相覆盖；
 *   便携版（target/release 下的主程序）一并归档，因为下一个变体构建就会把它顶掉。
 * - 产物名 / 大小 / SHA256 写入 samples/build-<flavor>.json，并复核另一变体产物仍在且哈希未变。
 *
 * 用法：node scripts/build-flavor.mjs [lgpl|gpl]
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, copyFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join, basename, extname } from "node:path";

const root = process.cwd();
const flavor = (process.argv[2] || "lgpl").toLowerCase();
if (flavor !== "lgpl" && flavor !== "gpl") {
  console.error(`未知变体：${flavor}（只接受 lgpl / gpl）`);
  process.exit(2);
}

const npm = process.platform === "win32" ? "npm.cmd" : "npm";
const cargo = process.platform === "win32" ? "cargo.exe" : "cargo";

// 版本单一来源：构建前把 package.json 的 version 注入 tauri.conf.json / Cargo.toml，
// 保证产物 --version、关于页与 tag 同源。注入失败即中止，不产出错版本包。
{
  const sync = spawnSync(process.execPath, [join(root, "scripts", "version-sync.mjs")], { stdio: "inherit" });
  if (sync.status !== 0) {
    console.error("版本注入失败，终止构建");
    process.exit(sync.status ?? 1);
  }
}

const featureArgs = flavor === "gpl" ? ["--features", "gpl"] : [];
// flavor-report 属于 dev-tools 二进制，预检时需要显式启用（安装包本身不带它）。
const preflightFeatures = flavor === "gpl" ? ["dev-tools,gpl"] : ["dev-tools"];
const overlayPath = "src-tauri/tauri.gpl.conf.json";
const distDir = join(root, "dist-artifacts", flavor);
// target 目录由两个变体共享：构建前必须清掉上一轮残留的安装包，否则会把另一变体的产物一起复制过来。
const bundleDir = join(root, "src-tauri", "target", "release", "bundle");
const reportPath = join(root, "samples", `build-${flavor}.json`);

function run(cmd, args, label) {
  console.log(`\n$ ${cmd} ${args.join(" ")}`);
  const started = Date.now();
  const result = spawnSync(cmd, args, { stdio: "inherit", shell: process.platform === "win32" });
  const seconds = Math.round((Date.now() - started) / 1000);
  if (result.status !== 0) {
    console.error(`\n[${label}] 失败：退出码 ${result.status}（${seconds}s）`);
    return false;
  }
  console.log(`[${label}] 完成（${seconds}s）`);
  return true;
}

function sha256(path) {
  const hash = createHash("sha256");
  hash.update(readFileSync(path));
  return hash.digest("hex");
}

function walk(dir, out = []) {
  if (!existsSync(dir)) return out;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else out.push(full);
  }
  return out;
}

const INSTALLER_EXT = new Set([".msi", ".exe", ".dmg", ".deb", ".rpm", ".appimage"]);

function writeReport(payload) {
  mkdirSync(join(root, "samples"), { recursive: true });
  writeFileSync(reportPath, JSON.stringify(payload, null, 2), "utf8");
  console.log(`\n报告已写入 ${reportPath}`);
}

// 0) 预检：先确认同一 feature 组合下编译期开关是期望值
const cargoArgs = [
  "run", "--quiet", "--manifest-path", "src-tauri/Cargo.toml",
  "--bin", "flavor-report", "--features", ...preflightFeatures,
];
let preflight;
try {
  const out = spawnSync(cargo, cargoArgs, { encoding: "utf8", shell: process.platform === "win32" });
  if (out.status !== 0) throw new Error(out.stderr || `exit ${out.status}`);
  preflight = JSON.parse(out.stdout.trim().split(/\r?\n/).pop());
} catch (error) {
  console.error(`无法运行 flavor-report：${error instanceof Error ? error.message : error}`);
  process.exit(1);
}

console.log(`变体：${flavor}`);
console.log(`编译期开关：${JSON.stringify(preflight)}`);
if (preflight.flavor !== flavor) {
  console.error(`编译期变体不一致：期望 ${flavor}，实际 ${preflight.flavor}`);
  process.exit(1);
}
if (flavor === "gpl" && (preflight.allowGpl !== true || preflight.requireGplBuild !== true)) {
  console.error("GPL 变体的编译期约束未生效（allowGpl / requireGplBuild 应为 true）");
  process.exit(1);
}
if (flavor === "lgpl" && (preflight.allowGpl !== false || preflight.requireGplBuild !== false)) {
  console.error("LGPL 变体的编译期约束不符合预期（allowGpl / requireGplBuild 应为 false）");
  process.exit(1);
}

/**
 * 出包前停掉还在跑的旧实例。
 *
 * 便携包就是从 `dist-artifacts/<flavor>` 里启动的，进程开着时 rmSync 会 EPERM，
 * 构建在第一步就红（DT-2194 就是人工 Stop-Process 才过的）。这里先列再停，
 * 让失败原因只剩真问题。真要保留实例时置 TRANSMUTIO_KEEP_INSTANCES=1。
 */
function stopRunningInstances() {
  if (process.platform !== "win32") return;
  if (process.env.TRANSMUTIO_KEEP_INSTANCES === "1") {
    console.log("[dist] 按 TRANSMUTIO_KEEP_INSTANCES=1 跳过停实例");
    return;
  }
  const ps = [
    "$name = 'Transmutio*'",
    "$running = @(Get-Process -Name $name -ErrorAction SilentlyContinue)",
    "foreach ($p in $running) { 'pid=' + $p.Id + ' name=' + $p.ProcessName }",
    "if ($running.Count -gt 0) { $running | Stop-Process -Force -ErrorAction SilentlyContinue; Start-Sleep -Milliseconds 800 }",
    "$left = @(Get-Process -Name $name -ErrorAction SilentlyContinue)",
    "'left=' + $left.Count",
  ].join("; ");
  const result = spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", ps], {
    encoding: "utf8",
  });
  const lines = (result.stdout || "")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  const killed = lines.filter((line) => line.startsWith("pid="));
  const left = lines.find((line) => line.startsWith("left="));
  if (killed.length) {
    console.log(`[dist] 已结束占用实例 ${killed.length} 个：${killed.join(" / ")}`);
  } else {
    console.log("[dist] 没有占用实例");
  }
  if (left && left !== "left=0") {
    console.error(`[dist] 仍有实例未退出（${left}）：产物目录可能被占用，构建会失败`);
  }
}

// 1) 清理本变体的产物目录 + 共享的 bundle 目录（另一个 dist-artifacts 目录不动）
stopRunningInstances();
rmSync(distDir, { recursive: true, force: true });
mkdirSync(distDir, { recursive: true });
rmSync(bundleDir, { recursive: true, force: true });

// 2) 构建（前端由 beforeBuildCommand 负责）
const tauriArgs = ["run", "tauri", "--", "build", ...featureArgs];
/** 传给 Tauri CLI 的配置 overlay（可合并成一份）。 */
let configPaths = flavor === "gpl" ? [overlayPath] : [];
const pkgVersion = JSON.parse(readFileSync(join(root, "package.json"), "utf8")).version;
// Debian / RPM 对版本号字符集的限制互相冲突（RPM 只接受 alnum/._+~^%，不接受 `-alpha2`；
// 而 Tauri 又要求配置里的 version 必须是 semver）。因此 Linux 只产出 deb + AppImage，
// 跳过 rpm；版本号本身保持不变，产物 `--version` 与 tag 仍严格一致。
if (process.platform === "linux" && /-alpha\d+$/.test(pkgVersion)) {
  const merged = flavor === "gpl" ? JSON.parse(readFileSync(join(root, overlayPath), "utf8")) : {};
  merged.bundle = { ...(merged.bundle || {}), targets: ["deb", "appimage"] };
  const linuxConfig = join(root, "samples", "linux-bundle-version.json");
  mkdirSync(join(root, "samples"), { recursive: true });
  writeFileSync(linuxConfig, JSON.stringify(merged, null, 2), "utf8");
  configPaths = [linuxConfig];
  console.log("[build] Linux 目标：deb + AppImage（跳过 rpm：其版本号不接受 semver 的 '-alpha'）");
}
for (const path of configPaths) tauriArgs.push("--config", path);
const startedAt = Date.now();
const ok = run(npm, tauriArgs, `tauri build (${flavor})`);
const seconds = Math.round((Date.now() - startedAt) / 1000);

// 3) 收集安装包
const artifacts = [];
for (const path of walk(bundleDir)) {
  if (!INSTALLER_EXT.has(extname(path).toLowerCase())) continue;
  const name = basename(path);
  const target = join(distDir, name);
  copyFileSync(path, target);
  artifacts.push({
    file: target,
    name,
    size: statSync(target).size,
    sha256: sha256(target),
    kind: "installer",
  });
}

// 3.1) 归档本次构建生成的 NSIS 脚本，供 check:bundle 做静态身份断言
//      （target/release/nsis 会被下一个变体覆盖，必须随产物一起留档）。
const generatedNsi = join(root, "src-tauri", "target", "release", "nsis", "x64", "installer.nsi");
if (existsSync(generatedNsi)) {
  copyFileSync(generatedNsi, join(distDir, "installer.generated.nsi"));
}

// 3.2) 归档便携包（target/release 下的主程序本体）。
//      这个目录是两个变体共用的：构建 GPL 时，同名/不同名的 exe 只会留下最新的那一份，
//      所以「把 target/release/xxx.exe 当作便携版交付路径」在另一变体构建后必然失效。
//      便携版必须和安装包一起落在 dist-artifacts/<flavor>/，报告里也要有它（下一轮的 otherVariant 会复核）。
//      关闭方式：PORTABLE=0（跨平台打包或只想验安装包时）。
if (process.env.PORTABLE !== "0") {
  const mergedConfig = JSON.parse(readFileSync(join(root, "src-tauri", "tauri.conf.json"), "utf8"));
  if (flavor === "gpl") Object.assign(mergedConfig, JSON.parse(readFileSync(join(root, overlayPath), "utf8")));
  const binaryName = mergedConfig.mainBinaryName || mergedConfig.productName;
  const exeSuffix = process.platform === "win32" ? ".exe" : "";
  const portableSource = join(root, "src-tauri", "target", "release", `${binaryName}${exeSuffix}`);
  if (existsSync(portableSource)) {
    const portableName = `${mergedConfig.productName}_${pkgVersion}_x64-portable${exeSuffix}`;
    const portableTarget = join(distDir, portableName);
    copyFileSync(portableSource, portableTarget);
    // 便携标记：与 exe 同目录出现时数据落 `<exe 目录>\data`（见 src-tauri/src/paths.rs）。
    // 分发 zip 必须把它和 exe 打进同一个目录，否则解压后又回到 %APPDATA% 那一套。
    writeFileSync(join(distDir, "Transmutio.portable"), "portable\n");
    artifacts.push({
      file: portableTarget,
      name: portableName,
      size: statSync(portableTarget).size,
      sha256: sha256(portableTarget),
      kind: "portable",
    });
    console.log(`[portable] ${binaryName}${exeSuffix} → dist-artifacts/${flavor}/${portableName}`);
  } else {
    console.warn(`[portable] 没找到 ${portableSource}，便携版未归档（安装包不受影响）`);
  }
}

// 4) 复核另一变体没有被覆盖
const other = flavor === "lgpl" ? "gpl" : "lgpl";
const otherReport = join(root, "samples", `build-${other}.json`);
let otherCheck = { flavor: other, reportExists: existsSync(otherReport), intact: null };
if (existsSync(otherReport)) {
  const prior = JSON.parse(readFileSync(otherReport, "utf8"));
  const rows = (prior.artifacts ?? []).map((item) => ({
    name: item.name,
    exists: existsSync(item.file),
    sameSize: existsSync(item.file) && statSync(item.file).size === item.size,
    sameSha256: existsSync(item.file) && sha256(item.file) === item.sha256,
  }));
  otherCheck.intact = rows.length > 0 && rows.every((r) => r.exists && r.sameSize && r.sameSha256);
  otherCheck.files = rows;
}

// 5) 安装包名必须能区分两个变体
const gplMarker = artifacts.every((a) => !/GPL/i.test(a.name));
const namesDistinct = flavor === "lgpl" ? gplMarker : artifacts.every((a) => /GPL/i.test(a.name));

writeReport({
  generatedAt: new Date().toISOString(),
  flavor,
  status: ok ? "ok" : "build-failed",
  seconds,
  compileTimeFlags: preflight,
  preflightProfile: "debug（flavor-report 的编译 profile；安装包为 release，debug_assertions=false）",
  cargoFeatures: featureArgs.join(" ") || "(none)",
  tauriConfig: flavor === "gpl" ? ["src-tauri/tauri.conf.json", overlayPath] : ["src-tauri/tauri.conf.json"],
  artifacts,
  artifactsEmpty: artifacts.length === 0,
  artifactNamesDistinct: namesDistinct,
  otherVariant: otherCheck,
  note:
    "安装包从 src-tauri/target/release/bundle 复制，便携版从 target/release 主程序复制，两者都落在 dist-artifacts/<flavor>/；" +
    "构建后的产物名/SHA256 用于确认两个变体互不覆盖（kind 区分 installer / portable）。",
});

if (!ok || artifacts.length === 0) {
  console.error(`构建失败或未产出安装包（${flavor}）`);
  process.exit(1);
}
if (!namesDistinct) console.error("安装包名称没有区分出 GPL/非 GPL，请检查 productName");
console.log(`\n产物已复制到 dist-artifacts/${flavor}/（${artifacts.length} 个安装包）`);
for (const a of artifacts) console.log(`  ${a.name}  ${a.size} bytes  sha256=${a.sha256}`);
