# probe68：关闭时有任务在跑，必须先问一句（P-44 机侧判据）。
#
# 判据四条，缺一条都说明这条能力没真做出来：
#   1. 有任务在排队时，点关闭窗口不消失（prevent_close 生效），确认层弹出；
#   2. 点「继续跑」→ 确认层收起、窗口仍在、任务还在队列；
#   3. 再点关闭 → 点「退出并中断」→ 进程在预算内退出（走的是正常关闭链路，不是强杀）；
#   4. 重启后那个任务被标成 failed + errorKind=interrupted。
#
# 全程不抢前台：起包交给 launch-behind（摆到屏幕外并归还前台），关窗用 WM_CLOSE 发给主窗，
# 页面内动作走 CDP，不移动真实鼠标。
#
# 用法：pwsh -NoProfile -File design\audit\probe68-closeguard.ps1 -Exe "<便携包>" [-Sample <图片>] [-OutDir <目录>]
param(
  [Parameter(Mandatory = $true)][string]$Exe,
  [string]$Sample = "",
  [string]$OutDir = "",
  [int]$ExitBudgetMs = 4000,
  [string]$Json = "p68.json"
)
$ErrorActionPreference = "Stop"
$repo = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$node = "C:\Program Files\nodejs\node.exe"
$mjs = Join-Path $PSScriptRoot "probe68-closeguard.mjs"
$launcher = Join-Path $PSScriptRoot "launch-behind.ps1"

if (-not $Sample) { $Sample = Join-Path $PSScriptRoot "samples\p40.png" }
if (-not (Test-Path -LiteralPath $Sample)) { "FAIL 找不到样本图片：$Sample"; exit 1 }
if (-not $OutDir) {
  $OutDir = Join-Path $env:TEMP "p68-out"
}
[void][IO.Directory]::CreateDirectory($OutDir)

Add-Type -Language CSharp @"
using System;
using System.Collections.Generic;
using System.Text;
using System.Runtime.InteropServices;
public static class WinClose3 {
  public delegate bool EnumProc(IntPtr hWnd, IntPtr lParam);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc cb, IntPtr p);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid);
  [DllImport("user32.dll")] public static extern IntPtr GetParent(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool IsWindow(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern int GetClassName(IntPtr hWnd, StringBuilder sb, int max);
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
  public static string ClassOf(IntPtr h) {
    var sb = new StringBuilder(256);
    GetClassName(h, sb, sb.Capacity);
    return sb.ToString();
  }
}
"@

function Get-MainHwnd([int]$TargetPid) {
  foreach ($h in [WinClose3]::TopWindows([uint32]$TargetPid)) {
    if ([WinClose3]::ClassOf($h) -eq "Tauri Window") { return $h }
  }
  return [IntPtr]::Zero
}

function Start-Behind([string]$Target) {
  $out = & pwsh -NoProfile -File $launcher -Exe $Target -Wait 14 -Keep 2>&1
  $line = ($out | Where-Object { "$_" -match '^pid=(\d+)' } | Select-Object -First 1)
  if (-not $line) {
    "FAIL launch (no pid line)"
    $out | ForEach-Object { "$_" }
    exit 1
  }
  return [pscustomobject]@{
    pid  = [int]([regex]::Match("$line", 'pid=(\d+)').Groups[1].Value)
    line = "$line"
  }
}

$fails = @()
$runs = @()

# ---- 1. 起包 + 造「有任务在排队」----
$app = Start-Behind $Exe
"launch $($app.line)"
$pid1 = $app.pid
$hwnd = Get-MainHwnd $pid1
if ($hwnd -eq [IntPtr]::Zero) { "FAIL 认不到主窗口（类名 Tauri Window）"; [void](Get-Process -Id $pid1).Kill(); exit 1 }
"main hwnd=$($hwnd.ToInt64())"

$prepJson = Join-Path $env:TEMP "p68-ids.json"
if (Test-Path -LiteralPath $prepJson) { [IO.File]::Delete($prepJson) }
Push-Location $repo
try {
  $prep = & $node $mjs --stage prepare --sample $Sample --outdir $OutDir --json $prepJson 2>&1
} finally { Pop-Location }
$prep | ForEach-Object { "$_" }
if ($LASTEXITCODE -ne 0) { $fails += "准备阶段没造出排队任务" }
$ids = @()
if (Test-Path -LiteralPath $prepJson) { $ids = (Get-Content -LiteralPath $prepJson -Raw | ConvertFrom-Json).ids }
"ids=$($ids -join ',')"

# ---- 2. 第一次点关闭：窗口不能消失 ----
[void][WinClose3]::PostMessage($hwnd, [WinClose3]::WM_CLOSE, [IntPtr]::Zero, [IntPtr]::Zero)
Start-Sleep -Milliseconds 1400
$aliveAfterClose = [WinClose3]::IsWindow($hwnd)
$procAlive = [bool](Get-Process -Id $pid1 -ErrorAction SilentlyContinue)
if (-not $aliveAfterClose) { $fails += "有任务在跑时窗口被关掉了（prevent_close 没生效）" }
if (-not $procAlive) { $fails += "有任务在跑时进程直接退出了" }
"afterClose windowAlive=$aliveAfterClose processAlive=$procAlive"

Push-Location $repo
try { $insp = & $node $mjs --stage inspect --shot (Join-Path $PSScriptRoot "samples\p68-guard") 2>&1 } finally { Pop-Location }
$insp | ForEach-Object { "$_" }
if ($LASTEXITCODE -ne 0) { $fails += "确认层没按预期弹出" }
$runs += "inspect=$LASTEXITCODE"

# ---- 3. 点「继续跑」：窗口与任务都要留住 ----
Push-Location $repo
try { $keep = & $node $mjs --stage keep 2>&1 } finally { Pop-Location }
$keep | ForEach-Object { "$_" }
if ($LASTEXITCODE -ne 0) { $fails += "点「继续跑」后状态不对" }
$runs += "keep=$LASTEXITCODE"
if (-not [WinClose3]::IsWindow($hwnd)) { $fails += "点「继续跑」后窗口却消失了" }

# ---- 4. 再点关闭 + 点「退出并中断」：必须真的退，且走正常链路 ----
[void][WinClose3]::PostMessage($hwnd, [WinClose3]::WM_CLOSE, [IntPtr]::Zero, [IntPtr]::Zero)
Start-Sleep -Milliseconds 1200
if (-not [WinClose3]::IsWindow($hwnd)) { $fails += "第二次点关闭时窗口直接关了，没再问一次" }

$t0 = Get-Date
Push-Location $repo
try { $exitOut = & $node $mjs --stage exit 2>&1 } finally { Pop-Location }
$exitOut | ForEach-Object { "$_" }
# 以「点击那一刻」为计时起点：从起 node 算会把 CDP 连接与页面等待也算进去（虚高约 1.8 s）。
$clickLine = ($exitOut | Where-Object { "$_" -match '^clickedAt=(\d+)' } | Select-Object -First 1)
if ("$clickLine" -match '^clickedAt=(\d+)') {
  $t0 = [DateTimeOffset]::FromUnixTimeMilliseconds([int64]$Matches[1]).LocalDateTime
}

$exitMs = -1
while (((Get-Date) - $t0).TotalMilliseconds -lt ($ExitBudgetMs + 2000)) {
  $p = Get-Process -Id $pid1 -ErrorAction SilentlyContinue
  if (-not $p -or $p.HasExited) { $exitMs = [int]((Get-Date) - $t0).TotalMilliseconds; break }
  Start-Sleep -Milliseconds 60
}
if ($exitMs -lt 0) { $fails += "点「退出并中断」后进程没退出" }
elseif ($exitMs -gt $ExitBudgetMs) { $fails += "退出耗时 $exitMs ms 超过预算 $ExitBudgetMs ms" }
"exitMs=$exitMs windowAlive=$([WinClose3]::IsWindow($hwnd))"

# 进程若还在（失败路径），先收掉，别影响后面重启取证
$p = Get-Process -Id $pid1 -ErrorAction SilentlyContinue
if ($p -and -not $p.HasExited) { [void]$p.Kill(); $p.WaitForExit(5000) }

# ---- 5. 重启：任务应被标成 interrupted ----
$app2 = Start-Behind $Exe
"relaunch $($app2.line)"
$pid2 = $app2.pid
Push-Location $repo
try { $rc = & $node $mjs --stage recheck --expect $ids[0] 2>&1 } finally { Pop-Location }
$rc | ForEach-Object { "$_" }
if ($LASTEXITCODE -ne 0) { $fails += "重启后任务没被标成 interrupted" }
$runs += "recheck=$LASTEXITCODE"

# 第二个任务没必要一直挂着：先清队列再关
Push-Location $repo
try {
  & $node -e "const {chromium}=require('playwright-core');(async()=>{const b=await chromium.connectOverCDP('http://127.0.0.1:9222');const p=b.contexts()[0].pages()[0];await p.evaluate(async()=>{await window.__TAURI_INTERNALS__.invoke('remove_finished_jobs',{});await window.__TAURI_INTERNALS__.invoke('set_job_paused',{paused:false});});await b.close();})()" 2>&1 | Out-Null
} finally { Pop-Location }

# ---- 6. 收尾：关掉探针起的实例，抹掉探针写进真实 appdata 的痕迹 ----
$hwnd2 = Get-MainHwnd $pid2
if ($hwnd2 -ne [IntPtr]::Zero) { [void][WinClose3]::PostMessage($hwnd2, [WinClose3]::WM_CLOSE, [IntPtr]::Zero, [IntPtr]::Zero); Start-Sleep -Milliseconds 1500 }
$p2 = Get-Process -Id $pid2 -ErrorAction SilentlyContinue
if ($p2 -and -not $p2.HasExited) { [void]$p2.Kill(); $p2.WaitForExit(5000) }

$appData = Join-Path $env:APPDATA "app.transmutio.desktop.gpl"
$hist = Join-Path $appData "jobs-history.json"
$trace = Join-Path $appData "shutdown-trace.txt"
$histBytes = if (Test-Path -LiteralPath $hist) { "history=$((Get-Item -LiteralPath $hist).Length)B" } else { "history=none" }
# 痕迹只留读数，不留文件：否则下次启动会把这批探针任务读回来，污染真实最近列表。
if (Test-Path -LiteralPath $hist) { [IO.File]::Delete($hist) }
$traceTail = @()
if (Test-Path -LiteralPath $trace) {
  $traceTail = @(Get-Content -LiteralPath $trace -Tail 8)
  [IO.File]::Delete($trace)
}
"trace:"; $traceTail | ForEach-Object { "  $_" }
"cleanup $histBytes traceLines=$($traceTail.Count)"

$report = [pscustomobject]@{
  exe        = $Exe
  ids        = $ids
  exit_ms    = $exitMs
  stages     = $runs
  trace_tail = $traceTail
  fails      = $fails
}
$jsonPath = Join-Path $env:TEMP $Json
$report | ConvertTo-Json -Depth 5 | Set-Content -LiteralPath $jsonPath -Encoding utf8
"json=$jsonPath"

if ($fails.Count -eq 0) {
  "PASS 关闭被拦、继续跑留住、退出并中断后进程退出（exitMs=$exitMs）、重启后标 interrupted"
  exit 0
}
foreach ($f in $fails) { "FAIL $f" }
exit 1
