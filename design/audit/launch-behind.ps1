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
  public const int SW_MINIMIZE = 6;
  public static readonly IntPtr HWND_BOTTOM = new IntPtr(1);
  public const uint SWP_NOSIZE = 0x0001;
  public const uint SWP_NOMOVE = 0x0002;
  public const uint SWP_NOACTIVATE = 0x0010;
}
"@

$env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = "--remote-debugging-port=9222 --disable-features=CalculateNativeWinOcclusion --disable-backgrounding-occluded-windows --disable-renderer-backgrounding"
# -WindowStyle Minimized：创建时就不抢焦点，也不会盖住用户正在看的窗口
$proc = Start-Process -FilePath $Exe -WorkingDirectory (Split-Path $Exe) -WindowStyle Minimized -PassThru
Start-Sleep -Seconds $Wait

# 等窗口句柄就绪后：放回正常大小（ShowWindow 默认 SW_SHOWNORMAL 会激活，所以用 SetWindowPos + NOACTIVATE），
# 再压到 z 序最底，全程不激活、不抢输入焦点。
for ($i = 0; $i -lt 20; $i++) {
  $p = Get-Process -Id $proc.Id -ErrorAction SilentlyContinue
  if ($p -and $p.MainWindowHandle -ne 0) { break }
  Start-Sleep -Milliseconds 500
}
$p = Get-Process -Id $proc.Id -ErrorAction SilentlyContinue
if ($p -and $p.MainWindowHandle -ne 0) {
  [WinZ]::ShowWindow($p.MainWindowHandle, 9) | Out-Null # SW_RESTORE，但紧接着 NOACTIVATE 摆位
  [WinZ]::SetWindowPos($p.MainWindowHandle, [WinZ]::HWND_BOTTOM, 0, 0, 0, 0, [WinZ]::SWP_NOMOVE -bor [WinZ]::SWP_NOSIZE -bor [WinZ]::SWP_NOACTIVATE) | Out-Null
  "pid=$($proc.Id) hwnd=$($p.MainWindowHandle) bottomed"
} else {
  "pid=$($proc.Id) no-window"
}
