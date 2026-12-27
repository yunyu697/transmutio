/** 「关闭窗口时」这一项与托盘可用性的关系：只翻译后端 `tray_state().available`，
 *  前端不新算任何东西（托盘建没建起来只有后端知道）。
 *
 *  `available === null` 表示还没读到（或读失败）——这时按可用处理：
 *  未知就锁功能，等于因为一次读失败把「驻留托盘」永久拿走；而真正不可用时，
 *  后端每次读到都会是 false，下一次打开就会锁上。 */
export type TrayOption = {
  /** 「驻留托盘」这一项是否禁用（原生 option disabled）。 */
  trayDisabled: boolean;
  /** 不可用时给的一行事实；可用时为 null，界面不多写一个字。 */
  note: string | null;
};

export function trayOption(available: boolean | null): TrayOption {
  if (available === false) {
    return { trayDisabled: true, note: "托盘没能建起来，只能退出应用" };
  }
  return { trayDisabled: false, note: null };
}
