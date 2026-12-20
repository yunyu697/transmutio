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
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT r);
  public struct RECT { public int L, T, R, B; }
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
$launchAt = Get-Date
$proc = Start-Process -FilePath $Exe -WorkingDirectory (Split-Path $Exe) -WindowStyle Minimized -PassThru

# 以前这里是「先睡 Wait 秒再摆位」——窗口在屏幕正中亮 18 秒，用户当然看得见（U-71）。
# 改成 100ms 轮询：句柄一出现立刻挪到屏幕外，再去等应用起完。
$hwnd = [IntPtr]::Zero
while (((Get-Date) - $launchAt).TotalSeconds -lt $Wait) {
  $p = Get-Process -Id $proc.Id -ErrorAction SilentlyContinue
  if ($p -and $p.MainWindowHandle -ne 0) { $hwnd = $p.MainWindowHandle; break }
  Start-Sleep -Milliseconds 100
}
if ($hwnd -ne [IntPtr]::Zero) {
  # 还原成正常尺寸（否则 WebView2 按最小化尺寸排版，截图与几何全废），同时整窗挪到屏幕外：
  # 「压到 z 序底」仍然会在桌面上露出一块，用户看得见就是打扰（U-71）。
  [WinZ]::ShowWindow($hwnd, [WinZ]::SW_SHOWNOACTIVATE) | Out-Null
  # 显式给尺寸：最小化创建时窗口还没拿到真实大小（量到过 13×13），
  # 只 NOSIZE 摆位会把这个尺寸留在屏幕外，WebView2 按 13px 排版、截图与几何全废。
  [WinZ]::SetWindowPos($hwnd, [WinZ]::HWND_BOTTOM, -6000, -6000, 1400, 880, [WinZ]::SWP_NOACTIVATE) | Out-Null
  $visibleMs = [int]((Get-Date) - $launchAt).TotalMilliseconds
  # 等应用把界面起完（这段时间窗口已经在屏幕外，看得见才怪）
  Start-Sleep -Seconds ([Math]::Max(2, $Wait - [int]($visibleMs / 1000)))
  # 万一起窗时还是抢了前台，把用户原来的窗口还回去。
  $fg = [WinZ]::GetForegroundWindow()
  $stolen = ($fg -eq $hwnd)
  if ($stolen) { [WinZ]::SetForegroundWindow($prevFg) | Out-Null; Start-Sleep -Milliseconds 200 }
  $kept = -not ([WinZ]::GetForegroundWindow() -eq $hwnd)
  # 再核一次窗口矩形：必须完全在屏幕外，用户才不可能看见。
  $rect = New-Object WinZ+RECT
  [void][WinZ]::GetWindowRect($hwnd, [ref]$rect)
  $off = ($rect.R -le -1000) -or ($rect.B -le -1000) -or ($rect.L -ge 20000)
  "pid=$($proc.Id) hwnd=$hwnd rect=$($rect.L),$($rect.T),$($rect.R),$($rect.B) offscreen=$off visibleMs=$visibleMs stolen=$stolen fgKept=$kept"
  if (-not $kept) { "WARN 前台仍未归还，用户窗口可能被压到后面" }
  if (-not $off) { "WARN 窗口还留在桌面可见区域" }
  if ($visibleMs -gt 1500) { "WARN 窗口在屏幕内停留 $visibleMs ms，偏久" }
} else {
  "pid=$($proc.Id) no-window"
}
