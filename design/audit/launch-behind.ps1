# 启动实机包但不抢前台：先最小化创建，再挂到 z 序底、不激活。
# 用法：pwsh -File design\audit\launch-behind.ps1 -Exe "D:\...\Transmutio GPL_1.5.3_x64-portable.exe"
param(
  [Parameter(Mandatory = $true)][string]$Exe,
  [int]$Wait = 12
)

Add-Type @"
using System;
using System.Runtime.InteropServices;
public static class WinZ {
  [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr hWnd, IntPtr hWndInsertAfter, int X, int Y, int cx, int cy, uint uFlags);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
  public const int SW_MINIMIZE = 6;
  public const int SW_SHOWNOACTIVATE = 4;
  public static readonly IntPtr HWND_BOTTOM = new IntPtr(1);
  public const uint SWP_NOSIZE = 0x0001;
  public const uint SWP_NOMOVE = 0x0002;
  public const uint SWP_NOACTIVATE = 0x0010;
}
"@

# 先记下用户此刻的前台窗口，收尾要把它还回前台（DT：SW_RESTORE 会激活，NOACTIVATE 摆位救不回来）。
$prevFg = [WinZ]::GetForegroundWindow()

$env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = "--remote-debugging-port=9222 --disable-features=CalculateNativeWinOcclusion --disable-backgrounding-occluded-windows --disable-renderer-backgrounding"
# -WindowStyle Minimized：创建时就不抢焦点，也不会盖住用户正在看的窗口
$proc = Start-Process -FilePath $Exe -WorkingDirectory (Split-Path $Exe) -WindowStyle Minimized -PassThru
Start-Sleep -Seconds $Wait

# 等窗口句柄就绪后：用 SW_SHOWNOACTIVATE 还原（不是 SW_RESTORE——那个会激活），
# 再压到 z 序最底；全程不激活、不抢输入焦点。
for ($i = 0; $i -lt 20; $i++) {
  $p = Get-Process -Id $proc.Id -ErrorAction SilentlyContinue
  if ($p -and $p.MainWindowHandle -ne 0) { break }
  Start-Sleep -Milliseconds 500
}
$p = Get-Process -Id $proc.Id -ErrorAction SilentlyContinue
if ($p -and $p.MainWindowHandle -ne 0) {
  [WinZ]::ShowWindow($p.MainWindowHandle, [WinZ]::SW_SHOWNOACTIVATE) | Out-Null
  [WinZ]::SetWindowPos($p.MainWindowHandle, [WinZ]::HWND_BOTTOM, 0, 0, 0, 0, [WinZ]::SWP_NOMOVE -bor [WinZ]::SWP_NOSIZE -bor [WinZ]::SWP_NOACTIVATE) | Out-Null
  Start-Sleep -Milliseconds 300
  # 万一 WebView2 起窗时还是抢了前台，把用户原来的窗口还回去。
  $fg = [WinZ]::GetForegroundWindow()
  $stolen = ($prevFg -ne [IntPtr]::Zero) -and ($fg -ne $prevFg) -and ($fg -eq $p.MainWindowHandle)
  if ($stolen) { [WinZ]::SetForegroundWindow($prevFg) | Out-Null; Start-Sleep -Milliseconds 200 }
  $kept = ([WinZ]::GetForegroundWindow() -eq $prevFg)
  "pid=$($proc.Id) hwnd=$($p.MainWindowHandle) bottomed stolen=$stolen fgKept=$kept"
  if (-not $kept) { "WARN 前台仍未归还，用户窗口可能被压到后面" }
} else {
  "pid=$($proc.Id) no-window"
}
