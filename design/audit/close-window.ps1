# 正常关闭一个已在运行的实例（发 WM_CLOSE，不是强杀）。
#
# 为什么单独做：P-40 的落盘挂在窗口 CloseRequested 上，`Stop-Process -Force` 不会走那条路。
# 用法：pwsh -NoProfile -File design\audit\close-window.ps1 -ProcessId <pid>
param([Parameter(Mandatory = $true)][int]$ProcessId, [int]$TimeoutSec = 25)

Add-Type -Language CSharp @"
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
public static class WinCloser {
  public delegate bool EnumProc(IntPtr hWnd, IntPtr lParam);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc cb, IntPtr p);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid);
  [DllImport("user32.dll")] public static extern IntPtr GetParent(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr hWnd, uint msg, IntPtr w, IntPtr l);
  public const uint WM_CLOSE = 0x0010;
  public static List<IntPtr> TopWindows(uint pid) {
    var list = new List<IntPtr>();
    EnumWindows((h, p) => {
      uint wpid; GetWindowThreadProcessId(h, out wpid);
      if (wpid == pid && GetParent(h) == IntPtr.Zero) list.Add(h);
      return true;
    }, IntPtr.Zero);
    return list;
  }
}
"@

$proc = Get-Process -Id $ProcessId -ErrorAction SilentlyContinue
if (-not $proc) { "已经是退出状态 pid=$ProcessId"; exit 0 }

$targets = [WinCloser]::TopWindows([uint32]$ProcessId)
foreach ($h in $targets) { [void][WinCloser]::PostMessage($h, [WinCloser]::WM_CLOSE, [IntPtr]::Zero, [IntPtr]::Zero) }

$waited = 0
while (-not $proc.HasExited -and $waited -lt ($TimeoutSec * 1000)) { Start-Sleep -Milliseconds 100; $waited += 100 }
if (-not $proc.HasExited) { "WARN 关闭超时，强杀 pid=$ProcessId"; [void]$proc.Kill(); $proc.WaitForExit(5000); exit 2 }
"closed pid=$ProcessId windows=$($targets.Count) waitedMs=$waited"
