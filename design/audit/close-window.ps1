# 正常关闭一个已在运行的实例（发 WM_CLOSE，不是强杀）。
#
# 为什么单独做：P-40 的落盘挂在窗口 CloseRequested 上，`Stop-Process -Force` 不会走那条路。
#
# 口径修正（P-42，2026-12-26 实测）：早先本脚本把 WM_CLOSE 发给**该进程全部顶层窗口**，
# 包括单实例插件那个不可见的 `app.transmutio.desktop.gpl-sic` 窗口。实测后果：
#   主窗 146 ms 就消失了，但进程 12 s 不退出（窗口没了、进程还在），于是被兜底强杀、留下「关不掉」的假象。
# 只给主窗口发（= 用户点标题栏关闭）时，同一版包 **153 ms 正常退出**。
# 所以这里改成只打主窗；要复现「关全部窗口」的异常路径请用 probe67-close.ps1（不带 -OnlyMain）。
#
# 用法：pwsh -NoProfile -File design\audit\close-window.ps1 -ProcessId <pid> [-TimeoutSec 8]
param([Parameter(Mandatory = $true)][int]$ProcessId, [int]$TimeoutSec = 8)

Add-Type -Language CSharp @"
using System;
using System.Collections.Generic;
using System.Text;
using System.Runtime.InteropServices;
public static class WinCloser {
  public delegate bool EnumProc(IntPtr hWnd, IntPtr lParam);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc cb, IntPtr p);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid);
  [DllImport("user32.dll")] public static extern IntPtr GetParent(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern int GetWindowTextLength(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern int GetWindowText(IntPtr hWnd, StringBuilder sb, int max);
  [DllImport("user32.dll")] public static extern int GetClassName(IntPtr hWnd, StringBuilder sb, int max);
  [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr hWnd, uint msg, IntPtr w, IntPtr l);
  public const uint WM_CLOSE = 0x0010;
  public static string TitleOf(IntPtr h) {
    var sb = new StringBuilder(512);
    GetWindowText(h, sb, sb.Capacity);
    return sb.ToString();
  }
  public static string ClassOf(IntPtr h) {
    var sb = new StringBuilder(256);
    GetClassName(h, sb, sb.Capacity);
    return sb.ToString();
  }
  /* 主窗口 = 类名为 "Tauri Window" 的顶层窗口。
     实测过的坑：单实例插件的隐藏窗口 (`app.transmutio.desktop.gpl-sic`) **也有标题**
     （`app.transmutio.desktop.gpl-siw`），所以「有标题」不足以认出主窗，必须按类名。 */
  public static List<IntPtr> MainWindows(uint pid) {
    var list = new List<IntPtr>();
    EnumWindows((h, p) => {
      uint wpid; GetWindowThreadProcessId(h, out wpid);
      if (wpid == pid && GetParent(h) == IntPtr.Zero && ClassOf(h) == "Tauri Window") list.Add(h);
      return true;
    }, IntPtr.Zero);
    return list;
  }
}
"@

$proc = Get-Process -Id $ProcessId -ErrorAction SilentlyContinue
if (-not $proc) { "已经是退出状态 pid=$ProcessId"; exit 0 }

$targets = [WinCloser]::MainWindows([uint32]$ProcessId)
if ($targets.Count -eq 0) { "FAIL 找不到有标题的主窗口 pid=$ProcessId（换 probe67-close.ps1 看全部窗口）"; exit 3 }
foreach ($h in $targets) { [void][WinCloser]::PostMessage($h, [WinCloser]::WM_CLOSE, [IntPtr]::Zero, [IntPtr]::Zero) }

$waited = 0
while (-not $proc.HasExited -and $waited -lt ($TimeoutSec * 1000)) { Start-Sleep -Milliseconds 50; $waited += 50 }
if (-not $proc.HasExited) {
  # 不在这里强杀：强杀会掩盖「进程为什么不退」，交给调用方决定并记录
  "WARN 主窗 WM_CLOSE 后 $($waited)ms 进程仍在 pid=$ProcessId（未强杀，请用 probe67 诊断）"
  exit 2
}
"closed pid=$ProcessId windows=$($targets.Count) waitedMs=$waited"
