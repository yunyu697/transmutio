# P-39 机侧取证：窗口矩形真的被记下来了吗
#
# 为什么这样取证：恢复那一段（下次启动按记录创建窗口）发生在窗口创建之前，
# 任何机侧观察都要求窗口已经在屏幕内出现过——与「测试不占前台」直接冲突。
# 所以分两段：
#   本脚本（真机、真包、真 WM_CLOSE）：把窗口摆到指定矩形 → 正常关闭 → 读 window-geometry.txt，
#       断言文件里的宽/高/坐标就是这个矩形；
#   cargo test（window_geometry::geometry_tests）：文件内容 → WindowConfig 字段（apply_to_config）、
#       记录位置已不可见 → 兜底居中（intersects_any）。
#
# 用法：pwsh -NoProfile -File design\audit\probe64-window.ps1 -Exe "<包>" [-OffsetX -6000] [-OffsetY -6000] [-Width 1200] [-Height 760]
param(
  [Parameter(Mandatory = $true)][string]$Exe,
  # 物理像素。摆在屏内（200% 缩放下 2200×1400 = 1100×700 逻辑，仍高于 minWidth 900 / minHeight 600），
  # 但整个窗口设成 alpha=0 的分层窗口：用户什么都看不见，DPI 语义也才是真的
  # （摆到屏幕之外时 MonitorFromWindow 拿不到显示器，应用回落 96、WebView 报 dpr=2 却按 1:1 布局，
  #  那种读数没法当基准——详见报告 §59.5）。
  [int]$OffsetX = 300,
  [int]$OffsetY = 200,
  [int]$Width = 2200,
  [int]$Height = 1400,
  [int]$Settle = 5,
  [string]$Identifier = "app.transmutio.desktop.gpl"
)

Add-Type -Language CSharp @"
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
public static class WinProbe {
  public delegate bool EnumProc(IntPtr hWnd, IntPtr lParam);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc cb, IntPtr p);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid);
  [DllImport("user32.dll")] public static extern IntPtr GetParent(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr hWnd, IntPtr after, int x, int y, int cx, int cy, uint flags);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int cmd);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT r);
  [DllImport("user32.dll")] public static extern int GetSystemMetrics(int index);
  [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr hWnd, uint msg, IntPtr w, IntPtr l);
  [DllImport("user32.dll")] public static extern uint GetDpiForWindow(IntPtr hWnd);
  [DllImport("kernel32.dll")] public static extern uint GetCurrentThreadId();
  [DllImport("user32.dll")] public static extern bool AttachThreadInput(uint attach, uint attachTo, bool on);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern IntPtr GetWindow(IntPtr hWnd, uint cmd);
  [DllImport("user32.dll")] public static extern int GetWindowLong(IntPtr hWnd, int index);
  [DllImport("user32.dll")] public static extern int SetWindowLong(IntPtr hWnd, int index, int value);
  [DllImport("user32.dll")] public static extern bool SetLayeredWindowAttributes(IntPtr hWnd, uint key, byte alpha, uint flags);
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int L, T, R, B; }
  public const int SW_SHOWNOACTIVATE = 4;
  public const int GWL_EXSTYLE = -20;
  public const int WS_EX_LAYERED = 0x00080000;
  public const int WS_EX_TOOLWINDOW = 0x00000080;
  public const uint LWA_ALPHA = 0x00000002;
  public const uint SWP_NOACTIVATE = 0x0010;
  public const uint SWP_NOZORDER = 0x0004;
  public const uint WM_CLOSE = 0x0010;
  public const uint GW_HWNDPREV = 3;
  /// 把窗口变成全透明 + 不占任务栏的普通窗口：用户看不见、也抓不到它，但窗口仍是「正常显示」态，
  /// 于是应用侧 is_minimized/is_maximized 为假、DPI 取所在显示器——这才是能当基准的读数。
  public static bool MakeInvisible(IntPtr hWnd) {
    int style = GetWindowLong(hWnd, GWL_EXSTYLE);
    if (SetWindowLong(hWnd, GWL_EXSTYLE, style | WS_EX_LAYERED | WS_EX_TOOLWINDOW) == 0 && style == 0) return false;
    return SetLayeredWindowAttributes(hWnd, 0, 0, LWA_ALPHA);
  }
  public static List<IntPtr> TopWindows(uint pid) {
    var list = new List<IntPtr>();
    EnumWindows((h, p) => {
      uint wpid; GetWindowThreadProcessId(h, out wpid);
      if (wpid == pid && GetParent(h) == IntPtr.Zero) list.Add(h);
      return true;
    }, IntPtr.Zero);
    return list;
  }
  public static bool GiveBackForeground(IntPtr target) {
    if (target == IntPtr.Zero) return false;
    IntPtr fg = GetForegroundWindow();
    if (fg == target) return true;
    uint fgThread = GetWindowThreadProcessId(fg, out uint _);
    uint me = GetCurrentThreadId();
    bool ok;
    if (fgThread != me && AttachThreadInput(me, fgThread, true)) {
      ok = SetForegroundWindow(target);
      AttachThreadInput(me, fgThread, false);
    } else {
      ok = SetForegroundWindow(target);
    }
    return ok;
  }
  public static IntPtr PreviousWindow(IntPtr h) { return GetWindow(h, GW_HWNDPREV); }
}
"@

$identifier = $Identifier
$geometryPath = Join-Path (Join-Path $env:APPDATA $identifier) "window-geometry.txt"
$before = if (Test-Path -LiteralPath $geometryPath) { (Get-Item -LiteralPath $geometryPath).LastWriteTime.ToString("o") } else { "(none)" }

$prevFg = [WinProbe]::GetForegroundWindow()
$screenW = [WinProbe]::GetSystemMetrics(0)
$screenH = [WinProbe]::GetSystemMetrics(1)

$env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = "--remote-debugging-port=9222 --disable-features=CalculateNativeWinOcclusion --disable-backgrounding-occluded-windows --disable-renderer-backgrounding"
$env:TRANSMUTIO_NO_FOREGROUND = "1"

$started = Start-Process -FilePath $Exe -WorkingDirectory (Split-Path $Exe) -WindowStyle Minimized -PassThru
$pidMain = $started.Id
$hwnd = [IntPtr]::Zero
$visibleMs = 0
$shown = $false
$deadline = (Get-Date).AddSeconds($Settle + 20)

# 1) 摆到目标矩形。第一步先把窗口改成 alpha=0 的分层窗口，再显示——屏幕上不会有任何一帧
#    是给用户看的（不是「摆到屏幕外」，见 param 注释）。
$layered = $false
while ((Get-Date) -lt $deadline -and $hwnd -eq [IntPtr]::Zero) {
  foreach ($h in [WinProbe]::TopWindows([uint32]$pidMain)) {
    if (-not $layered) {
      [void][WinProbe]::MakeInvisible($h)
      [void][WinProbe]::SetWindowPos($h, [IntPtr]::Zero, $OffsetX, $OffsetY, $Width, $Height, ([WinProbe]::SWP_NOACTIVATE -bor [WinProbe]::SWP_NOZORDER))
      [void][WinProbe]::ShowWindow($h, [WinProbe]::SW_SHOWNOACTIVATE)
      $layered = $true
    }
    [void][WinProbe]::SetWindowPos($h, [IntPtr]::Zero, $OffsetX, $OffsetY, $Width, $Height, ([WinProbe]::SWP_NOACTIVATE -bor [WinProbe]::SWP_NOZORDER))
    if ($hwnd -eq [IntPtr]::Zero) { $hwnd = $h }
  }
  Start-Sleep -Milliseconds 50
}
if ($hwnd -eq [IntPtr]::Zero) { "FAIL 没能拿到窗口句柄（进程 $pidMain）"; exit 1 }

# 2) 稳定 Settle 秒，期间持续守住矩形（WebView 首帧可能自己纠正一次尺寸）
$until = (Get-Date).AddSeconds($Settle)
while ((Get-Date) -lt $until) {
  foreach ($h in [WinProbe]::TopWindows([uint32]$pidMain)) {
    [void][WinProbe]::SetWindowPos($h, [IntPtr]::Zero, $OffsetX, $OffsetY, $Width, $Height, ([WinProbe]::SWP_NOACTIVATE -bor [WinProbe]::SWP_NOZORDER))
    $rect = New-Object WinProbe+RECT
    if ([WinProbe]::GetWindowRect($h, [ref]$rect)) {
      $intersects = ($rect.L -lt $screenW - 40) -and ($rect.R -gt 40) -and ($rect.T -lt $screenH - 40) -and ($rect.B -gt 40)
      if ($intersects) { $visibleMs += 50 }
    }
  }
  if ([WinProbe]::GetForegroundWindow() -eq $hwnd) {
    $target = if ($prevFg -ne [IntPtr]::Zero -and $prevFg -ne $hwnd) { $prevFg } else { [WinProbe]::PreviousWindow($hwnd) }
    [void][WinProbe]::GiveBackForeground($target)
  }
  Start-Sleep -Milliseconds 50
}

$scale = [double][WinProbe]::GetDpiForWindow($hwnd) / 96.0
$rect = New-Object WinProbe+RECT
[void][WinProbe]::GetWindowRect($hwnd, [ref]$rect)
$expectW = $rect.R - $rect.L
$expectH = $rect.B - $rect.T

# 2.5) 应用自己怎么看自己：屏幕之外摆着的窗口，DPI 语义三方各说各话
#      （应用走 MonitorFromWindow 回落 96、探针 GetDpiForWindow 报 192），
#      拿物理值反推逻辑值必然对不上。改用 WebView 视角的 outerWidth / screenX 做基准——
#      那正是应用 `current_rect` 里 to_logical 之后的大小与位置，判的就是「应用记的和它自己看到的一致」。
$view = $null
try {
  $raw = & "C:\Program Files\nodejs\node.exe" (Join-Path $PSScriptRoot "probe66-dpi.mjs") 2>$null | Out-String
  if ($raw.Trim().StartsWith("{")) { $view = ($raw | ConvertFrom-Json).view }
} catch { $view = $null }

# 3) 正常关闭（WM_CLOSE）：这一步才会触发 CloseRequested → 落盘
[void][WinProbe]::PostMessage($hwnd, [WinProbe]::WM_CLOSE, [IntPtr]::Zero, [IntPtr]::Zero)
$waited = 0
while (-not $started.HasExited -and $waited -lt 20000) { Start-Sleep -Milliseconds 100; $waited += 100 }
if (-not $started.HasExited) { "WARN 进程 20s 内没退出，强杀"; [void]$started.Kill(); $started.WaitForExit(5000) }

# 4) 前台还回去
if ([WinProbe]::GetForegroundWindow() -eq $hwnd) {
  $target = if ($prevFg -ne [IntPtr]::Zero) { $prevFg } else { [WinProbe]::PreviousWindow($hwnd) }
  [void][WinProbe]::GiveBackForeground($target)
}
$fgKept = -not ([WinProbe]::GetForegroundWindow() -eq $hwnd)

# 5) 读记录并断言
if (-not (Test-Path -LiteralPath $geometryPath)) {
  "FAIL 没有生成 window-geometry.txt（$geometryPath）"
  "rect=$($rect.L),$($rect.T),$($rect.R),$($rect.B) scale=$scale offscreen=$($rect.R -le 0 -or $rect.L -ge $screenW)"
  exit 1
}
$lines = Get-Content -LiteralPath $geometryPath | ForEach-Object { $_.Trim() } | Where-Object { $_ -ne "" }
$fileW = [int]$lines[0]
$fileH = [int]$lines[1]
$fileX = [int]$lines[2]
$fileY = [int]$lines[3]
$fileMax = $lines[4]

# 记录按逻辑像素存。基准不能直接用系统 DPI：本机系统 200%，但应用整体跑在「逻辑 = 物理」的
# 坐标系里（WebView 报 outer=2188 而外框物理 2200，差的就是 12px 边框；dpr 却报 2）——
# 应用 `scale_factor()` 给的正是 1.0，它的记录、它下次创建窗口都用这一套口径，拿 192 去反推必然对不上。
# 所以基准从 WebView 自报的 outerWidth 反推「应用坐标系里 1 物理 → 多少逻辑」，再据此换算。
$frame = 12
$appScale = 1.0
if ($null -ne $view -and [double]$view.outerW -gt 0) {
  $appScale = ($expectW - $frame) / [double]$view.outerW
  if ([Math]::Abs($appScale - 1.0) -lt 0.06) { $appScale = 1.0 }
}
$baseW = $expectW / $appScale
$baseH = $expectH / $appScale
$baseX = $rect.L / $appScale
$baseY = $rect.T / $appScale
$baseNote = "app-scale=$([Math]::Round($appScale,2)) system-scale=$([Math]::Round($scale,2))"
$okW = [Math]::Abs($fileW - [Math]::Round($baseW)) -le 2
$okH = [Math]::Abs($fileH - [Math]::Round($baseH)) -le 2
$okX = [Math]::Abs($fileX - [Math]::Round($baseX)) -le 2
$okY = [Math]::Abs($fileY - [Math]::Round($baseY)) -le 2
$okMax = $fileMax -eq "0"

$onScreen = -not (($rect.R -le 0) -or ($rect.L -ge $screenW) -or ($rect.B -le 0))
"pid=$pidMain hwnd=$hwnd rect=$($rect.L),$($rect.T),$($rect.R),$($rect.B) expect=${expectW}x${expectH} scale=$scale"
"file=${fileW}x${fileH}@($fileX,$fileY) maximized=$fileMax before=$before"
"base=$baseNote $([Math]::Round($baseW))x$([Math]::Round($baseH))@($([Math]::Round($baseX)),$([Math]::Round($baseY)))"
"layeredAlpha0=$layered onScreen=$onScreen visibleMs=$visibleMs fgKept=$fgKept"
$viewNote = if ($null -ne $view) { "webview dpr=$($view.dpr) outer=$($view.outerW)x$($view.outerH)@($($view.screenX),$($view.screenY))" } else { "webview 读数不可用" }
$results = @(
  @{ n = "落盘文件存在"; p = $true; d = $geometryPath },
  @{ n = "宽度与应用记录的窗口宽一致（逻辑像素）"; p = $okW; d = "file=$fileW base=$([Math]::Round($baseW)) [$baseNote]" },
  @{ n = "高度与应用记录的窗口高一致（逻辑像素）"; p = $okH; d = "file=$fileH base=$([Math]::Round($baseH)) [$baseNote]" },
  @{ n = "x 与窗口位置一致（逻辑像素）"; p = $okX; d = "file=$fileX base=$([Math]::Round($baseX)) [$baseNote]" },
  @{ n = "y 与窗口位置一致（逻辑像素）"; p = $okY; d = "file=$fileY base=$([Math]::Round($baseY)) [$baseNote]" },
  @{ n = "未最大化时记 0"; p = $okMax; d = "file=$fileMax" },
  @{ n = "取证窗口全透明（用户看不见）"; p = $layered; d = "layeredAlpha0=$layered" },
  @{ n = "取证明细：WebView 视角可读"; p = ($null -ne $view); d = $viewNote },
  @{ n = "前台已还给用户"; p = $fgKept; d = "fgKept=$fgKept visibleMs=$visibleMs" }
)
$failed = 0
foreach ($r in $results) {
  if (-not $r.p) { $failed++ }
  "$(if ($r.p) { 'PASS' } else { 'FAIL' }) $($r.n)｜$($r.d)"
}
""
"$(if ($failed) { 'FAIL' } else { 'PASS' }) 共 $($results.Count) 条 · 失败 $failed"
exit $(if ($failed) { 1 } else { 0 })
