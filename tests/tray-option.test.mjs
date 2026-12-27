import test from "node:test";
import assert from "node:assert/strict";
import { trayOption } from "../src/lib/trayOption.ts";

test("托盘可用：驻留托盘可选，界面不多写一个字", () => {
  assert.deepEqual(trayOption(true), { trayDisabled: false, note: null });
});

test("托盘没建起来：驻留托盘禁用，并给一行事实", () => {
  const opt = trayOption(false);
  assert.equal(opt.trayDisabled, true);
  assert.equal(opt.note, "托盘没能建起来，只能退出应用");
});

test("还没读到（或读失败）：按可用处理，不因为一次读失败把功能锁死", () => {
  assert.deepEqual(trayOption(null), { trayDisabled: false, note: null });
});
