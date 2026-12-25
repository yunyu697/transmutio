import test from "node:test";
import assert from "node:assert/strict";
import { dominantKind, filterByKind, kindOfPath, PRIMARY_METHOD } from "../src/lib/openFiles.ts";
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
