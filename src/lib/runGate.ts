/**
 * 主按钮的「能不能开始」只有一个出口（U-92）。
 *
 * 背景：底栏那颗主按钮以前是「点进去再说」——按下之后 `start()` 里按顺序查一串前置条件，
 * 命中就用 toast 报错（"请先添加…"/"未找到 ffmpeg…"/"分段格式应为…"）。全仓这类前置守卫
 * 有 40 条（视频 10 / 音频 8 / 图片 6 / 合成 6 / 高级 9），用户按下去才知道不行，
 * 而且同一句话在 toast 里说完就没了：按钮看着还是亮的。
 *
 * 判据：
 *   1. 前置条件只算一次，算出的原因同时给按钮（`disabled` + `title`）和底栏那一行；
 *   2. 点了不让点 = 不再弹 toast；运行时失败（入队被后端拒绝）仍然 toast，那是运行时；
 *   3. 原因写成「怎么做」，不留「为什么不行」的解释段落。
 *
 * 用法：
 *   const blocker = gate(
 *     !ffmpegReady && "未找到 ffmpeg：去设置里指一条可用的路径",
 *     isSplit && !segments && "分段写成逐行「开始-结束」，例如 0-30",
 *   );
 *   <button disabled={busy || Boolean(blocker)} title={blocker ?? "按当前参数处理 3 个文件"}>
 */
export type Gate = string | null;

export function gate(...reasons: Array<string | false | null | undefined | 0 | "">): Gate {
  for (const reason of reasons) {
    if (reason) return reason as string;
  }
  return null;
}
