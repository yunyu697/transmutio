# 批 S（P-56）：上机一键体检。
#
# 一批的机侧取证原本要手工拼三段：三窗全关（probe67）→ 跟随系统四步（probe70）→ 26 屏矩阵（probe69），
# 每段各自起包、各自记 pid、各自确认「窗口没露脸」。漏跑一段、或拿错 pid 关错实例，都要靠人盯。
# 这里把三段收成一条命令：自己起包、自己收尾、自己汇总，任一段红就退出码 1。
#
# 用法：
#   pwsh -NoProfile -File design\audit\onbox-check.ps1 -Exe "<官方包路径>" [-Round r199] [-OutDir <目录>]
#
# 约定（与既有探针同口径）：
#   · 全程屏幕外：两段起包都走 launch-behind.ps1，要求 visibleMs=0 且 fgKept=True；
#   · 三窗全关与主窗路径是两条路，这里只跑「三窗全打」（旧 close-window.ps1 的口径，最脏的一条）；
#   · 关窗统一走 close-window.ps1 的 WM_CLOSE，不用 Stop-Process 冒充正常关闭。
param(
  [Parameter(Mandatory = $true)][string]$Exe,
  [string]$Round = "onbox",
  [string]$OutDir = "",
  [int]$CloseTimeoutsSec = 12,
  [int]$ThreeWinBudgetMs = 8000
)
$ErrorActionPreference = "Stop"
$audit = $PSScriptRoot
if (-not $OutDir) { $OutDir = Join-Path $env:TEMP ("onbox-" + (Get-Date -Format "yyyyMMdd-HHmmss")) }
if (-not (Test-Path $OutDir)) { New-Item -ItemType Directory -Path $OutDir | Out-Null }
$shots = Join-Path $OutDir "shots"
if (-not (Test-Path $shots)) { New-Item -ItemType Directory -Path $shots | Out-Null }

if (-not (Test-Path -LiteralPath $Exe)) { throw "找不到包：$Exe" }
$exeInfo = Get-Item -LiteralPath $Exe
$node = (Get-Command node -ErrorAction SilentlyContinue).Source
if (-not $node) { $node = "C:\Program Files\nodejs\node.exe" }
if (-not (Test-Path -LiteralPath $node)) { throw "找不到 node：$node" }
Write-Host "[onbox] 包：$($exeInfo.Name)  $($exeInfo.Length) B"
Write-Host "[onbox] 输出：$OutDir"

$fails = @()
$checks = [ordered]@{}

# ---------------------------------------------------------------- 段 A：三窗全关
Write-Host "`n[onbox] A/2 三窗全关（probe67，全打顶层窗口）"
$p67 = & pwsh -NoProfile -File (Join-Path $audit "probe67-close.ps1") -Exe $Exe -TimeoutSec $CloseTimeoutsSec -Json "p67-onbox.json" 2>&1
$p67 | ForEach-Object { Write-Host "    $_" }
$p67line = ($p67 | Where-Object { "$_" -match '^verdict=' } | Select-Object -First 1)
$a = @{ verdict = ""; exitMs = -1; mainAlive = ""; windowsAfter = -1 }
if ($p67line) {
  $m = [regex]::Match("$p67line", 'verdict=(\S+) exitMs=(-?\d+) windowGoneMs=(-?\d+) mainAlive=(\S+) sync=(\S+) threads=(\d+) children=(\d+) windowsAfter=(\d+)')
  if ($m.Success) {
    $a.verdict = $m.Groups[1].Value
    $a.exitMs = [int]$m.Groups[2].Value
    $a.mainAlive = $m.Groups[4].Value
    $a.windowsAfter = [int]$m.Groups[8].Value
  }
}
$checks["threeWindowClose"] = $a
if ($a.verdict -ne "exited") { $fails += "A 三窗全关后进程没退出（verdict=$($a.verdict)）" }
if ($a.exitMs -lt 0) { $fails += "A 退出耗时无读数" }
elseif ($a.exitMs -gt $ThreeWinBudgetMs) { $fails += "A 退出耗时 $($a.exitMs) ms 超过预算 $ThreeWinBudgetMs ms" }
if ($a.windowsAfter -gt 0) { $fails += "A 进程已退但还剩 $($a.windowsAfter) 个顶层窗口" }

# ---------------------------------------------------------------- 段 B：界面矩阵（跟随系统 + 26 屏）
Write-Host "`n[onbox] B/2 起包（屏幕外）→ 跟随系统 → 26 屏"
$bpid = 0
try {
  $launch = & pwsh -NoProfile -File (Join-Path $audit "launch-behind.ps1") -Exe $Exe -Wait 14 -Keep -Width 1067 -Height 645 2>&1
  $launch | ForEach-Object { Write-Host "    $_" }
  $lline = ($launch | Where-Object { "$_" -match '^pid=(\d+)' } | Select-Object -First 1)
  if (-not $lline) { throw "起包没拿到 pid 行" }
  $bpid = [int]([regex]::Match("$lline", 'pid=(\d+)').Groups[1].Value)
  $vm = [int]([regex]::Match("$lline", 'visibleMs=(\d+)').Groups[1].Value)
  $fk = [regex]::Match("$lline", 'fgKept=(\w+)').Groups[1].Value
  $checks["launch"] = @{ pid = $bpid; visibleMs = $vm; fgKept = $fk }
  if ($vm -ne 0) { $fails += "B 起包时窗口在屏幕内 $vm ms" }
  if ($fk -ne "True") { $fails += "B 起包抢了前台（fgKept=$fk）" }

  Write-Host "`n[onbox] B1 跟随系统四步（probe70）"
  $json70 = Join-Path $OutDir "probe70.json"
  $p70 = & $node (Join-Path $audit "probe70-follow.mjs") --json $json70 --round "$Round-follow" 2>&1
  $code70 = $LASTEXITCODE
  $p70 | ForEach-Object { Write-Host "    $_" }
  $checks["followSystem"] = @{ exit = $code70 }
  if ($code70 -ne 0) { $fails += "B1 跟随系统判据红（probe70 exit=$code70）" }

  Write-Host "`n[onbox] B2 26 屏矩阵（probe69）"
  $p69 = & $node (Join-Path $audit "probe69-narrow.mjs") --out $shots --json (Join-Path $OutDir "probe69.json") --round "$Round-narrow" 2>&1
  $code69 = $LASTEXITCODE
  $p69 | ForEach-Object { Write-Host "    $_" }
  $summary69 = ($p69 | Where-Object { "$_" -match '^\[.+\] \d+ 屏 @' } | Select-Object -Last 1)
  $checks["screens"] = @{ exit = $code69; line = "$summary69" }
  if ($code69 -ne 0) { $fails += "B2 26 屏矩阵红（probe69 exit=$code69）" }
}
finally {
  if ($bpid -gt 0) {
    Write-Host "`n[onbox] 收尾：关窗（close-window.ps1，pid=$bpid）"
    $cw = & pwsh -NoProfile -File (Join-Path $audit "close-window.ps1") -ProcessId $bpid 2>&1
    $cw | ForEach-Object { Write-Host "    $_" }
    $checks["close"] = @{ line = "$($cw | Select-Object -Last 1)" }
    Start-Sleep -Milliseconds 600
    if (Get-Process -Id $bpid -ErrorAction SilentlyContinue) { $fails += "B 收尾关窗后实例 $bpid 还在（close-window 超时）" }
  }
}

# ---------------------------------------------------------------- 汇总
$report = [ordered]@{
  round = $Round
  at = (Get-Date).ToString("o")
  exe = $exeInfo.FullName
  exeBytes = $exeInfo.Length
  exeSha256 = (Get-FileHash -LiteralPath $Exe -Algorithm SHA256).Hash.ToLower()
  checks = $checks
  fails = $fails
  pass = ($fails.Count -eq 0)
}
$jsonPath = Join-Path $OutDir "onbox-$Round.json"
$report | ConvertTo-Json -Depth 8 | Set-Content -LiteralPath $jsonPath -Encoding utf8

Write-Host ""
if ($fails.Count -eq 0) {
  Write-Host "[onbox] PASS 三窗全关 exitMs=$($a.exitMs) ms｜跟随系统 4 步 + 26 屏全绿｜全程屏幕外（visibleMs=$($checks['launch'].visibleMs), fgKept=$($checks['launch'].fgKept)）"
  Write-Host "[onbox] 读数：$jsonPath"
  exit 0
}
Write-Host "[onbox] FAIL $($fails.Count) 条"
foreach ($f in $fails) { Write-Host "  - $f" }
Write-Host "[onbox] 读数：$jsonPath"
exit 1
