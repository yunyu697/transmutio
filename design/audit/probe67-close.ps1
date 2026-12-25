# probe67：查清「发 WM_CLOSE 后进程不退出」到底是哪一环没走通。
#
# 背景（P-42）：批 O 的 probe65 用 close-window.ps1 发 WM_CLOSE，25 s 后进程还在，按兜底强杀（exit 2）。
# 当时只看进程，没看窗口——于是「窗口不关」和「窗口关了但进程不走」这两种完全不同的情况被混成了一件事。
# 本探针把两者分开：窗口句柄是否仍存在（IsWindow）、顶层窗口数怎么变、进程是否退出，各自单独记。
#
# 用法：pwsh -NoProfile -File design\audit\probe67-close.ps1 -Exe "<包路径>" [-TimeoutSec 12]
# 结果：控制台一行 ASCII 摘要；明细写到 $env:TEMP\p67.json（UTF-8）。
param(
  [Parameter(Mandatory = $true)][string]$Exe,
  [int]$TimeoutSec = 12,
  # 只给主窗口发 WM_CLOSE（对应「用户点标题栏关闭」）；默认发全部顶层窗口（对应旧 close-window.ps1 的口径）。
  # 两种口径必须分开测：单实例插件的隐藏窗口被一起关掉，会走进一条现实中不会出现的路径。
  [switch]$OnlyMain,
  # -Assert：按「真实用户路径」判（强制只打主窗），要求进程在 CloseBudgetMs 内退出。
  # 这是 P-42 的判据：窗口关掉不等于应用退出，必须同时盯进程。
  [switch]$Assert,
  [int]$CloseBudgetMs = 3000,
  [string]$Json = "p67.json"
)
if ($Assert) { $OnlyMain = $true }
$ErrorActionPreference = "Stop"

Add-Type -Language CSharp @"
using System;
using System.Collections.Generic;
using System.Text;
using System.Runtime.InteropServices;
public static class WinClose2 {
  public delegate bool EnumProc(IntPtr hWnd, IntPtr lParam);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc cb, IntPtr p);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid);
  [DllImport("user32.dll")] public static extern IntPtr GetParent(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool IsWindow(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern int GetClassName(IntPtr hWnd, StringBuilder sb, int max);
  [DllImport("user32.dll")] public static extern int GetWindowText(IntPtr hWnd, StringBuilder sb, int max);
  [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr hWnd, uint msg, IntPtr w, IntPtr l);
  [DllImport("user32.dll", SetLastError = true)]
  public static extern IntPtr SendMessageTimeout(IntPtr hWnd, uint msg, IntPtr w, IntPtr l, uint flags, uint timeout, out IntPtr result);
  public const uint WM_CLOSE = 0x0010;
  public const uint SMTO_ABORTIFHUNG = 0x0002;
  public static List<IntPtr> TopWindows(uint pid) {
    var list = new List<IntPtr>();
    EnumWindows((h, p) => {
      uint wpid; GetWindowThreadProcessId(h, out wpid);
      if (wpid == pid && GetParent(h) == IntPtr.Zero) list.Add(h);
      return true;
    }, IntPtr.Zero);
    return list;
  }
  public static string ClassOf(IntPtr h) {
    var sb = new StringBuilder(256);
    GetClassName(h, sb, sb.Capacity);
    return sb.ToString();
  }
  public static string TitleOf(IntPtr h) {
    var sb = new StringBuilder(512);
    GetWindowText(h, sb, sb.Capacity);
    return sb.ToString();
  }
  /* 同步发 WM_CLOSE：返回值 0 表示超时（窗口过程没在时限内处理完），可据此判「挂起」。
     这是与 PostMessage 的唯一区别——PostMessage 只投递，投出去就没下文了。 */
  public static bool SyncClose(IntPtr h, uint ms) {
    IntPtr r;
    IntPtr ok = SendMessageTimeout(h, WM_CLOSE, IntPtr.Zero, IntPtr.Zero, SMTO_ABORTIFHUNG, ms, out r);
    return ok != IntPtr.Zero;
  }
}
"@

function Snapshot([int]$TargetPid) {
  $items = @()
  foreach ($h in [WinClose2]::TopWindows([uint32]$TargetPid)) {
    $items += [pscustomobject]@{
      hwnd  = $h.ToInt64()
      cls   = [WinClose2]::ClassOf($h)
      title = [WinClose2]::TitleOf($h)
      vis   = [WinClose2]::IsWindowVisible($h)
    }
  }
  return $items
}

# ---- 起包：交给 launch-behind 摆到屏幕外（它自己会把前台还回去），只取 pid ----
$launcher = Join-Path $PSScriptRoot "launch-behind.ps1"
$launchOut = & pwsh -NoProfile -File $launcher -Exe $Exe -Wait 14 -Keep 2>&1
$line = ($launchOut | Where-Object { "$_" -match '^pid=(\d+)' } | Select-Object -First 1)
if (-not $line) {
  "FAIL launch (no pid line)"
  $launchOut | ForEach-Object { "$_" }
  exit 1
}
$targetPid = [int]([regex]::Match("$line", 'pid=(\d+)').Groups[1].Value)
"launch $line"

$before = Snapshot $targetPid
"windows_before=$($before.Count)"
foreach ($w in $before) { "  hwnd=$($w.hwnd) vis=$($w.vis) cls=$($w.cls) title=$($w.title)" }

# 主窗口：先按类名认（Tauri 主窗的类名恒为 "Tauri Window"），认不到再退到「有标题的第一个」。
# 实测坑：单实例插件的隐藏窗口也有标题（app.transmutio.desktop.gpl-siw），只按标题会认错。
$main = ($before | Where-Object { $_.cls -eq "Tauri Window" } | Select-Object -First 1)
if (-not $main) { $main = ($before | Where-Object { $_.title -gt "" } | Select-Object -First 1) }
if (-not $main) { $main = $before | Select-Object -First 1 }
if (-not $main) { "FAIL 没有顶层窗口，无法取证"; [void](Get-Process -Id $targetPid).Kill(); exit 1 }
"main hwnd=$($main.hwnd) title=$($main.title)"

# ---- 阶段 1：PostMessage(WM_CLOSE)（-OnlyMain 只给主窗，默认给全部顶层窗口）----
$targets = if ($OnlyMain) { @($main) } else { $before }
$postOk = @()
foreach ($w in $targets) {
  $h = [IntPtr]::new([int64]$w.hwnd)
  $postOk += [WinClose2]::PostMessage($h, [WinClose2]::WM_CLOSE, [IntPtr]::Zero, [IntPtr]::Zero)
}
"posted=$($postOk.Count) targets=$($targets.Count) onlyMain=$($OnlyMain.IsPresent) ok=$(($postOk | Where-Object { $_ }).Count)"

$t0 = Get-Date
$exitMs = -1
$goneMs = -1
$mainH = [IntPtr]::new([int64]$main.hwnd)
while (((Get-Date) - $t0).TotalMilliseconds -lt ($TimeoutSec * 1000)) {
  $p = Get-Process -Id $targetPid -ErrorAction SilentlyContinue
  if (-not $p -or $p.HasExited) { $exitMs = [int]((Get-Date) - $t0).TotalMilliseconds; break }
  if ($goneMs -lt 0 -and -not [WinClose2]::IsWindow($mainH)) { $goneMs = [int]((Get-Date) - $t0).TotalMilliseconds }
  Start-Sleep -Milliseconds 100
}
$procNow = Get-Process -Id $targetPid -ErrorAction SilentlyContinue
$after = Snapshot $targetPid
$mainAlive = [WinClose2]::IsWindow($mainH)

# ---- 阶段 2：还没退就再诊断一次 ----
$syncResult = "skipped"
$threads = 0
$children = @()
if ($exitMs -lt 0) {
  $threads = if ($procNow) { $procNow.Threads.Count } else { 0 }
  $children = @(Get-CimInstance Win32_Process -Filter "ParentProcessId=$targetPid" -ErrorAction SilentlyContinue | ForEach-Object { "$($_.Name):$($_.ProcessId)" })
  if ($mainAlive) {
    # 窗口还在：用同步发送判「窗口过程是否挂起」，这也是「消息是否真的被处理」的判据
    $syncResult = if ([WinClose2]::SyncClose($mainH, 3000)) { "handled" } else { "hung-or-timeout" }
    Start-Sleep -Milliseconds 800
    $procNow = Get-Process -Id $targetPid -ErrorAction SilentlyContinue
    if (-not $procNow -or $procNow.HasExited) { $exitMs = [int]((Get-Date) - $t0).TotalMilliseconds }
    $mainAlive = [WinClose2]::IsWindow($mainH)
  } else {
    $syncResult = "window-already-gone"
  }
}

# ---- 结论 ----
$verdict = if ($exitMs -ge 0) {
  "exited"
} elseif (-not $mainAlive) {
  "window-closed-process-alive"
} else {
  "window-refuses-to-close"
}

$report = [pscustomobject]@{
  exe            = $Exe
  pid            = $targetPid
  windows_before = $before
  windows_after  = $after
  main_hwnd      = $main.hwnd
  main_alive     = $mainAlive
  exit_ms        = $exitMs
  window_gone_ms = $goneMs
  sync_result    = $syncResult
  threads        = $threads
  children       = $children
  only_main      = $OnlyMain.IsPresent
  verdict        = $verdict
}
$jsonPath = Join-Path $env:TEMP $Json
$report | ConvertTo-Json -Depth 6 | Set-Content -LiteralPath $jsonPath -Encoding utf8

"verdict=$verdict exitMs=$exitMs windowGoneMs=$goneMs mainAlive=$mainAlive sync=$syncResult threads=$threads children=$($children.Count) windowsAfter=$($after.Count)"
foreach ($w in $after) { "  after hwnd=$($w.hwnd) vis=$($w.vis) cls=$($w.cls)" }
"json=$jsonPath"

# 清理（这是收尾，不算取证）：确认已退的不动，未退的强杀
$p = Get-Process -Id $targetPid -ErrorAction SilentlyContinue
$cleaned = "none"
if ($p -and -not $p.HasExited) { [void]$p.Kill(); $p.WaitForExit(5000); $cleaned = "killed" }
"cleanup=$cleaned"

# ---- 判据（-Assert）----
if ($Assert) {
  $fails = @()
  if ($verdict -ne "exited") {
    $fails += "关闭后进程没退出（verdict=$verdict，mainAlive=$mainAlive）"
  }
  if ($exitMs -lt 0) {
    $fails += "进程始终没退出，退出耗时无读数"
  } elseif ($exitMs -gt $CloseBudgetMs) {
    $fails += "退出耗时 $exitMs ms 超过预算 $CloseBudgetMs ms"
  }
  if (($after | Measure-Object).Count -gt 0 -and $verdict -eq "exited") {
    $fails += "进程已退出但仍有 $($after.Count) 个顶层窗口（句柄没释放干净）"
  }
  if ($fails.Count -eq 0) {
    "PASS 关闭主窗后进程已退出（exitMs=$exitMs，预算 $CloseBudgetMs ms）"
    exit 0
  }
  foreach ($f in $fails) { "FAIL $f" }
  exit 1
}
