/* 批 N 机侧取证（P-37）：拖文件夹展开的真值
 *
 * 为什么这样取证：Tauri 的拖放走 Windows 原生 IDropTarget，CDP 里派发 DOM 拖放事件
 * 不会触发 onDragDropEvent，要真造一次系统拖放就得把资源管理器摆到前台拖——违反
 * 「测试不占前台」。所以分两段取证：
 *   本脚本：真机上调后端命令 `expand_dirs`（前端 addPaths 第一步就是它），读真值；
 *           再把结果喂给既有的 `probe_files`，证明「展开 20 个 → 20 条媒体信息、类型都是图片」。
 *   渲染那一段复用 probe60-openfile 已验过的「addPaths → 清单 N 行」链路（同一入口）。
 *
 * 用法：node design/audit/probe62-expand.mjs --dir20 <目录> --mixed <目录> [--json <文件>]
 *   在 1.9.3 旧包上跑必须红（没有这个命令），这是判据不恒真的反证。
 */
import { chromium } from "playwright-core";
import fs from "node:fs";

const argv = process.argv.slice(2);
const argOf = (name) => {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : "";
};
const DIR20 = argOf("--dir20");
const MIXED = argOf("--mixed");
const EMPTY = argOf("--empty");
const MISSING = argOf("--missing") || "D:\\definitely\\not\\here-dir";
const JSON_OUT = argOf("--json");

if (!DIR20 || !MIXED) {
  console.error("缺参数：--dir20 <含 20 张图的目录> --mixed <混装目录>");
  process.exit(2);
}

const b = await chromium.connectOverCDP("http://127.0.0.1:9222");
const ctx = b.contexts()[0];
const page = ctx.pages()[0];
await page.waitForTimeout(2200);

const call = (cmd, args) =>
  page.evaluate(
    async ([c, a]) => {
      try {
        return { ok: true, value: await window.__TAURI_INTERNALS__.invoke(c, a) };
      } catch (error) {
        return { ok: false, error: String(error && error.message ? error.message : error) };
      }
    },
    [cmd, args],
  );

const results = [];
const check = (name, pass, detail) => {
  results.push({ name, pass, detail });
  console.log(`${pass ? "PASS" : "FAIL"} ${name}｜${detail}`);
};

const nameOf = (p) => p.replace(/^.*[\\/]/, "");

/* 1) 20 张图的文件夹 */
const dir20 = await call("expand_dirs", { paths: [DIR20] });
if (!dir20.ok) {
  check("expand_dirs 命令存在", false, dir20.error);
} else {
  const value = dir20.value || {};
  const files = value.files || [];
  const names = files.map(nameOf);
  check("展开 20 张图的文件夹", value.directories === 1 && files.length === 20, `directories=${value.directories} files=${files.length}`);
  check("没被判超量截断", value.truncated === false, `truncated=${value.truncated}`);
  check("顺序稳定（本层按名）", names[0] === "img_01.png" && names[19] === "img_20.png", `首=${names[0]} 尾=${names[19]}`);
}

/* 2) 混装文件夹：3 张图 + notes.txt + todo.md */
const mixed = await call("expand_dirs", { paths: [MIXED] });
if (!mixed.ok) {
  check("混装文件夹展开", false, mixed.error);
} else {
  const value = mixed.value || {};
  const files = value.files || [];
  const names = files.map(nameOf);
  const nonImage = names.filter((n) => !/\.(png|jpg|jpeg|gif|webp|bmp|tif|tiff|avif)$/i.test(n));
  check("混装文件夹：目录里 5 个文件全都回来了（类型判定归前端）", value.directories === 1 && files.length === 5, `files=${files.length}`);
  check("混装文件夹：非图片那 2 个也在列表里（前端负责报「已跳过」）", nonImage.length === 2, `非图片=${nonImage.join(",")}`);
}

/* 3) 空文件夹 */
if (EMPTY) {
  const empty = await call("expand_dirs", { paths: [EMPTY] });
  const value = (empty.ok && empty.value) || {};
  check("空文件夹：directories=1 且 files=0（前端据此说「文件夹里没有文件」）", value.directories === 1 && (value.files || []).length === 0, `directories=${value.directories} files=${(value.files || []).length}`);
}

/* 4) 不存在的路径 */
const missing = await call("expand_dirs", { paths: [MISSING] });
const mv = (missing.ok && missing.value) || {};
check("不存在的路径静默丢掉", mv.directories === 0 && (mv.files || []).length === 0, `directories=${mv.directories} files=${(mv.files || []).length}`);

/* 5) 文件 + 文件夹混给：文件原样、文件夹展开，不重复 */
const both = await call("expand_dirs", { paths: [DIR20, `${DIR20}\\img_01.png`] });
const bv = (both.ok && both.value) || {};
const bothFiles = bv.files || [];
const uniq = new Set(bothFiles.map((p) => p.toLowerCase()));
check("文件与文件夹混给：同名文件不重复", bothFiles.length === uniq.size && bothFiles.length === 20, `files=${bothFiles.length} unique=${uniq.size}`);

/* 6) 展开结果喂给既有 probe_files：20 条都是图片 */
if (dir20.ok && (dir20.value.files || []).length) {
  const probe = await call("probe_files", { paths: dir20.value.files });
  if (!probe.ok) {
    check("probe_files 读展开结果", false, probe.error);
  } else {
    const infos = probe.value || [];
    const kinds = infos.reduce((acc, i) => {
      acc[i.kind] = (acc[i.kind] || 0) + 1;
      return acc;
    }, {});
    check("展开 20 个 → 20 条媒体信息", infos.length === 20, `infos=${infos.length}`);
    check("按方法过滤后 20 条都能用（kind 全是 image）", kinds.image === 20, JSON.stringify(kinds));
  }
}

const failed = results.filter((r) => !r.pass);
if (JSON_OUT) fs.writeFileSync(JSON_OUT, JSON.stringify({ results, failed: failed.length }, null, 2), "utf8");
console.log(`\n${failed.length ? "FAIL" : "PASS"} 共 ${results.length} 条 · 失败 ${failed.length}`);
await b.close();
process.exit(failed.length ? 1 : 0);
