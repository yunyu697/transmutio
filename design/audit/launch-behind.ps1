# 启动实机包做验收，但窗口从头到尾不出现在桌面、也不抢前台。
#
# 用法：pwsh -NoProfile -File design\audit\launch-behind.ps1 -Exe "<包路径>" [-Wait 16] [-ExeArgs "<文件路径>"]
#
# -ExeArgs：命令行带文件启动的取证（P-36）。只传文件路径，别传开关。
#
# 历史（U-71 / U-75）：
#   1.0 先睡 -Wait 秒再摆位            → 窗口在屏幕正中亮十几秒
#   2.0 ShowWindow(SW_RESTORE)          → 这个 API 自带激活，后面再 NOACTIVATE 也救不回来
#   3.0 100ms 轮询 + 屏幕外摆位          → 挪走之前仍有 3 秒左右可见（MainWindowHandle 要等窗口可见才给值，
#                                          而那时窗口已经在屏幕正中画出来了）
#   4.0（本版）EnumWindows 直接按 PID 拿顶层窗口句柄，窗口还没显示就先摆到屏幕外，
#       再按 50ms 采样真实矩形统计「在屏幕内的可见毫秒数」，结束时报数。
param(
  # 给 -Exe 就是「起一个新进程再摆走」；给 -ProcessId 就是「把已经在跑的进程摆走」（反证旧包时用）。
  [string]$Exe = "",
  [int]$ProcessId = 0,
  [int]$Wait = 16,
  [int]$Width = 1400,
  [int]$Height = 880,
  [string]$ExeArgs = "",
  [switch]$Keep
)
if (-not $Exe -and $ProcessId -le 0) { throw "要么给 -Exe，要么给 -ProcessId" }

Add-Type -Language CSharp @"
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
public static class WinBehind {
  public delegate bool EnumProc(IntPtr hWnd, IntPtr lParam);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc cb, IntPtr p);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern IntPtr GetParent(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr hWnd, IntPtr after, int x, int y, int cx, int cy, uint flags);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int cmd);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT r);
  [DllImport("user32.dll")] public static extern int GetSystemMetrics(int index);
  [DllImport("user32.dll")] public static extern IntPtr GetWindow(IntPtr hWnd, uint cmd);
  /* 注意：GetCurrentThreadId 在 kernel32，不在 user32（写 user32 会在首次调用时抛
     "Unable to find an entry point"，导致归还逻辑整段失效、前台一直被抢）。 */
  [DllImport("kernel32.dll")] public static extern uint GetCurrentThreadId();
  [DllImport("user32.dll")] public static extern bool AttachThreadInput(uint attach, uint attachTo, bool on);
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int L, T, R, B; }
  public const int SW_SHOWNOACTIVATE = 4;
  public const uint SWP_NOACTIVATE = 0x0010;
  public const uint SWP_NOZORDER = 0x0004;
  public const uint GW_HWNDPREV = 3;
  /* 把前台还给 target。
     只调用 SetForegroundWindow 是无效的：本进程不是前台线程，系统直接忽略（U-106 实测 fgKept=False）。
     正解是 AttachThreadInput 挂到当前前台线程上，借它的许可再切走，然后立刻脱离。 */
  public static bool GiveBackForeground(IntPtr target) {
    if (target == IntPtr.Zero) return false;
    IntPtr fg = GetForegroundWindow();
    if (fg == target) return true;
    uint fgThread = GetWindowThreadProcessId(fg, out uint _);
    uint me = GetCurrentThreadId();
    bool ok = false;
    if (fgThread != me && AttachThreadInput(me, fgThread, true)) {
      ok = SetForegroundWindow(target);
      AttachThreadInput(me, fgThread, false);
    } else {
      ok = SetForegroundWindow(target);
    }
    return ok;
  }
  /* 退而求其次：前台被抢时，取抢者的前一个 Z 序窗口作为归还目标。 */
  public static IntPtr PreviousWindow(IntPtr h) { return GetWindow(h, GW_HWNDPREV); }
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

$OFF = -8000            # 屏幕外起始坐标（多屏也只可能出现在负值或 -8000 处）
$prevFg = [WinBehind]::GetForegroundWindow()
$screenW = [WinBehind]::GetSystemMetrics(0)
$screenH = [WinBehind]::GetSystemMetrics(1)

$env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = "--remote-debugging-port=9222 --disable-features=CalculateNativeWinOcclusion --disable-backgrounding-occluded-windows --disable-renderer-backgrounding"
# 单实例会把窗口拉回前台（P-35 的行为）：验收期间必须关掉，否则第二实例一起来就抢焦点。
$env:TRANSMUTIO_NO_FOREGROUND = "1"

$launchAt = Get-Date
$procId = if ($ProcessId -gt 0) {
  $ProcessId
} else {
  $started = if ($ExeArgs) {
    Start-Process -FilePath $Exe -ArgumentList $ExeArgs -WorkingDirectory (Split-Path $Exe) -WindowStyle Minimized -PassThru
  } else {
    Start-Process -FilePath $Exe -WorkingDirectory (Split-Path $Exe) -WindowStyle Minimized -PassThru
  }
  $started.Id
}

$visibleMs = 0
$visibleSamples = 0
$positioned = 0
$shown = $false
$hwndMain = [IntPtr]::Zero
$reclaimed = 0

# 主循环：每 50ms 拿一次该 PID 的顶层窗口，先摆位再显示，最后统计可见时间。
while (((Get-Date) - $launchAt).TotalSeconds -lt $Wait) {
  foreach ($h in [WinBehind]::TopWindows([uint32]$procId)) {
    # 先摆位（显式尺寸：最小化创建时窗口还没拿到真实大小，量到过 13×13）
    [void][WinBehind]::SetWindowPos($h, [IntPtr]::Zero, $OFF, $OFF, $Width, $Height, ([WinBehind]::SWP_NOACTIVATE -bor [WinBehind]::SWP_NOZORDER))
    $positioned++
    if ($h -eq $hwndMain -or $hwndMain -eq [IntPtr]::Zero) { $hwndMain = $h }
    if (-not $shown) {
      # 摆好位置之后再让它显示：这一步不会有任何一帧出现在屏幕内
      [void][WinBehind]::ShowWindow($h, [WinBehind]::SW_SHOWNOACTIVATE)
      $shown = $true
    }
    # 采样真实矩形：只要落在屏幕内就算这一帧被看见了
    $rect = New-Object WinBehind+RECT
    if ([WinBehind]::GetWindowRect($h, [ref]$rect)) {
      $intersects = ($rect.L -lt $screenW - 40) -and ($rect.R -gt 40) -and ($rect.T -lt $screenH - 40) -and ($rect.B -gt 40)
      if ($intersects -and [WinBehind]::IsWindowVisible($h)) {
        $visibleSamples++
        $visibleMs += 50
      }
    }
  }
  # 前台一旦被这个进程抢走，当场还回去：窗口虽然在屏幕外，键盘焦点被它拿走同样算「占前台」。
  if ($hwndMain -ne [IntPtr]::Zero -and [WinBehind]::GetForegroundWindow() -eq $hwndMain) {
    $target = if ($prevFg -ne [IntPtr]::Zero -and $prevFg -ne $hwndMain) { $prevFg } else { [WinBehind]::PreviousWindow($hwndMain) }
    if ([WinBehind]::GiveBackForeground($target)) { $reclaimed++ }
  }
  Start-Sleep -Milliseconds 50
}

# 收尾：再核一次矩形、把前台还给用户原来的窗口
$rect = New-Object WinBehind+RECT
if ($hwndMain -ne [IntPtr]::Zero) { [void][WinBehind]::GetWindowRect($hwndMain, [ref]$rect) }
$fg = [WinBehind]::GetForegroundWindow()
$stolen = ($fg -eq $hwndMain)
if ($stolen) {
  # 先还给启动前的那个窗口；它可能已经不在了，那就退到本进程窗口的前一个 Z 序窗口。
  $target = if ($prevFg -ne [IntPtr]::Zero -and $prevFg -ne $hwndMain) { $prevFg } else { [WinBehind]::PreviousWindow($hwndMain) }
  [void][WinBehind]::GiveBackForeground($target)
  Start-Sleep -Milliseconds 250
  if ([WinBehind]::GetForegroundWindow() -eq $hwndMain) {
    [void][WinBehind]::GiveBackForeground([WinBehind]::PreviousWindow($hwndMain))
    Start-Sleep -Milliseconds 200
  }
}
$kept = -not ([WinBehind]::GetForegroundWindow() -eq $hwndMain)
$off = ($rect.R -le 0) -or ($rect.L -ge $screenW) -or ($rect.B -le 0)

"pid=$procId hwnd=$hwndMain rect=$($rect.L),$($rect.T),$($rect.R),$($rect.B) offscreen=$off visibleMs=$visibleMs visibleSamples=$visibleSamples positioned=$positioned reclaimed=$reclaimed stolen=$stolen fgKept=$kept"
if (-not $off) { "WARN 窗口停留在屏幕内（rect 与屏幕相交）" }
if ($visibleMs -gt 0) { "WARN 采样到窗口在屏幕内 $visibleMs ms（$visibleSamples 帧），验收过程被看见了" }
if (-not $kept) { "WARN 前台没还回去，用户窗口被压到后面" }
