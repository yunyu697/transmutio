# 改窗口尺寸但不抢前台：SetWindowPos + NOACTIVATE，随后压回 z 序底。
# 用法：pwsh -File design\audit\resize-behind.ps1 -W 1027 -Ht 685
param([int]$W = 1027, [int]$Ht = 685)

Add-Type @"
using System;
using System.Runtime.InteropServices;
public static class WinZB {
  [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr hWnd, IntPtr hWndInsertAfter, int X, int Y, int cx, int cy, uint uFlags);
  public static readonly IntPtr HWND_BOTTOM = new IntPtr(1);
  public const uint SWP_NOZORDER = 0x0004;
  public const uint SWP_NOACTIVATE = 0x0010;
}
"@

$p = Get-Process | Where-Object { $_.ProcessName -like "Transmutio*" } | Select-Object -First 1
if (-not $p) { throw "Transmutio 未运行" }
$p.Refresh(); $hw = $p.MainWindowHandle
if ($hw -eq 0) { throw "拿不到主窗口句柄" }
# 尺寸改完紧接着压到底：全程 NOACTIVATE，用户的前台窗口不受影响。
[WinZB]::SetWindowPos($hw, [IntPtr]::Zero, 40, 40, $W, $Ht, [WinZB]::SWP_NOZORDER -bor [WinZB]::SWP_NOACTIVATE) | Out-Null
[WinZB]::SetWindowPos($hw, [WinZB]::HWND_BOTTOM, 0, 0, 0, 0, 0x0001 -bor 0x0002 -bor [WinZB]::SWP_NOACTIVATE) | Out-Null
Start-Sleep -Milliseconds 900
"wanted ${W}x${Ht} hwnd=$hw bottomed"
