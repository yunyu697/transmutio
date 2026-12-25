import test from "node:test";
import assert from "node:assert/strict";
import { dominantKind, expandNotes, filterByKind, kindOfPath, PRIMARY_METHOD } from "../src/lib/openFiles.ts";
import { findMethod } from "../src/catalog.ts";

test("按扩展名判类型：大小写与两种分隔符都要认", () => {
  assert.equal(kindOfPath("D:\\v\\a.MP4"), "video");
  assert.equal(kindOfPath("/home/u/mix.M4a"), "audio");
  assert.equal(kindOfPath("C:\\pics\\x.PNG"), "image");
});

test("未知扩展名、无扩展名、点开头的隐藏文件都不算", () => {
  assert.equal(kindOfPath("C:\\a\\notes.txt"), null);
  assert.equal(kindOfPath("C:\\a\\README"), null);
  assert.equal(kindOfPath("C:\\a\\.gitignore"), null);
  assert.equal(kindOfPath(""), null);
});

test("多数票决定主类型", () => {
  const paths = ["C:\\a\\1.png", "C:\\a\\2.png", "C:\\a\\3.jpg", "C:\\a\\4.mp4"];
  assert.equal(dominantKind(paths), "image");
});

test("平票取先出现的类型", () => {
  assert.equal(dominantKind(["C:\\a\\1.mp3", "C:\\a\\2.png"]), "audio");
  assert.equal(dominantKind(["C:\\a\\1.png", "C:\\a\\2.mp3"]), "image");
});

test("全都不认识时返回 null（调用方据此直接放弃，而不是猜）", () => {
  assert.equal(dominantKind(["C:\\a\\x.txt", "C:\\a\\y.zzz"]), null);
  assert.equal(dominantKind([]), null);
});

test("只把主类型的文件交给面板，其余留给既有跳过提示", () => {
  const paths = ["C:\\a\\1.png", "C:\\a\\2.mp4", "C:\\a\\3.jpg"];
  assert.deepEqual(filterByKind(paths, "image"), ["C:\\a\\1.png", "C:\\a\\3.jpg"]);
});

test("每个类型的主方法都在目录里且可用（写错 id 会让送进来的文件没落点）", () => {
  for (const id of Object.values(PRIMARY_METHOD)) {
    const method = findMethod(id);
    assert.ok(method, `主方法 ${id} 不存在`);
    assert.equal(method.implemented, true, `主方法 ${id} 未实现`);
  }
});

test("文件夹展开的提示：从哪来、截断、空文件夹、跳过、重复，按这个顺序拼", () => {
  assert.deepEqual(expandNotes({ directories: 1, truncated: false, expanded: 20, skipped: 0, duplicates: 0 }), [
    "来自 1 个文件夹",
  ]);
  assert.deepEqual(expandNotes({ directories: 2, truncated: true, expanded: 4000, skipped: 3, duplicates: 1 }), [
    "来自 2 个文件夹",
    "文件过多，只展开了前 4000 个",
    "已跳过 3 个不受支持的文件",
    "1 个文件已在列表中",
  ]);
});

test("空文件夹要说「文件夹里没有文件」；同批还夹着文件时不许说", () => {
  assert.deepEqual(expandNotes({ directories: 1, truncated: false, expanded: 0, skipped: 0, duplicates: 0 }), [
    "来自 1 个文件夹",
    "文件夹里没有文件",
  ]);
  // 拖了一个文件 + 一个空文件夹：文件进了清单，这时说「文件夹里没有文件」是假话
  assert.deepEqual(expandNotes({ directories: 1, truncated: false, expanded: 1, skipped: 0, duplicates: 0 }), [
    "来自 1 个文件夹",
  ]);
});

test("只拖文件（没有文件夹）时，不提文件夹", () => {
  assert.deepEqual(expandNotes({ directories: 0, truncated: false, expanded: 1, skipped: 0, duplicates: 0 }), []);
  assert.deepEqual(expandNotes({ directories: 0, truncated: false, expanded: 1, skipped: 2, duplicates: 0 }), [
    "已跳过 2 个不受支持的文件",
  ]);
});