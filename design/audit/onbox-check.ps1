# 批 S（P-56）：上机一键体检。
#
# 一批的机侧取证原本要手工拼三段：三窗全关（probe67）→ 跟随系统四步（probe70）→ 26 屏矩阵（probe69），
# 每段各自起包、各自记 pid、各自确认「窗口没露脸」。漏跑一段、或拿错 pid 关错实例，都要靠人盯。
# 这里把三段收成一条命令：自己起包、自己收尾、自己汇总，任一段红就退出码 1。
#
# 批 T（P-61）：体检自己空转不会被发现——包路径写错走 throw（有退出码但没有结论行、没有 JSON）、
# 段 A 读数全 -1 只累加几条没读数的 fails、段 B 抢了前台只判一列。现在把三种判定抽成纯函数
# （Test-ExePath / Test-ThreeWinClose / Test-LaunchLine），并加 -SelfTest 喂坏读数必须红。
#
# 批 AD（P-92）：`probe-ab.mjs`（队列状态 37 条）只在取证那两次手工跑过，之后每版没人跑——
# 判据不进一条命令就等于没写。段 C 把它接进来，且**另起一个实例**：它的第一条判据是
# 「干净数据根首跑不暂停」，复用段 B 那个跑过任务的实例会把这个「干净」测成假的。
# 段 C 只判探针出口（退出码 / 条数 / 失败数 / JSON 在不在），各写一种坏读数进 -SelfTest。
#
# 批 AE（P-95）：段 C 原来在这里手写一份「预期 37 条」，探针里也写一份——两个数字两个真相。
# 现在条数只在探针的 EXPECTED_CHECKS 声明、随 JSON 的 expect 传出来，这里读它比对；
# 另加一种坏读数：JSON 没带 expect（老探针 / 半截文件）也判红。
#
# 用法：
#   pwsh -NoProfile -File design\audit\onbox-check.ps1 -Exe "<官方包路径>" [-Round r199] [-OutDir <目录>]
#   pwsh -NoProfile -File design\audit\onbox-check.ps1 -SelfTest      # 不真起包，秒级
#
# 约定（与既有探针同口径）：
#   · 全程屏幕外：三段起包都走 launch-behind.ps1，要求 visibleMs=0 且 fgKept=True；
#   · 三窗全关与主窗路径是两条路，这里只跑「三窗全打」（旧 close-window.ps1 的口径，最脏的一条）；
#   · 关窗统一走 close-window.ps1 的 WM_CLOSE，不用 Stop-Process 冒充正常关闭；
#   · 段 C 跑完删它新建的便携数据根（`-KeepData` 保留），否则下一次第一条判据必红。
param(
  [string]$Exe = "",
  [string]$Round = "onbox",
  [string]$OutDir = "",
  [string]$Sample = "",
  [int]$CloseTimeoutsSec = 12,
  [int]$ThreeWinBudgetMs = 8000,
  [switch]$KeepData,
  [switch]$SelfTest
)
$ErrorActionPreference = "Stop"
$audit = $PSScriptRoot

# ---------------------------------------------------------------- 判定（纯函数：只吃读数，不碰进程）
function Test-ExePath([string]$path) {
  if (-not $path) { return @("包路径为空（-Exe 必填）") }
  if (-not (Test-Path -LiteralPath $path)) { return @("找不到包：$path") }
  $item = Get-Item -LiteralPath $path
  if ($item.Length -le 0) { return @("包是空文件（0 B）：$path") }
  return @()
}

function Test-ThreeWinClose($a, [int]$budgetMs = 8000) {
  $f = @()
  if ($a.verdict -ne "exited") { $f += "A 三窗全关后进程没退出（verdict=$($a.verdict)）" }
  if ($a.exitMs -lt 0) { $f += "A 退出耗时无读数" }
  elseif ($a.exitMs -gt $budgetMs) { $f += "A 退出耗时 $($a.exitMs) ms 超过预算 $budgetMs ms" }
  if ($a.windowsAfter -gt 0) { $f += "A 进程已退但还剩 $($a.windowsAfter) 个顶层窗口" }
  if ($a.windowsAfter -lt 0) { $f += "A 没读到残留窗口数" }
  return $f
}

function Test-LaunchLine([string]$line) {
  if (-not $line) { return @("B 起包没拿到 pid 行") }
  $f = @()
  if ($line -notmatch 'pid=(\d+)') { $f += "B 起包行没有 pid" }
  $mvm = [regex]::Match($line, 'visibleMs=(\d+)')
  if (-not $mvm.Success) { $f += "B 起包行没有 visibleMs 读数" }
  elseif ([int]$mvm.Groups[1].Value -ne 0) { $f += "B 起包时窗口在屏幕内 $($mvm.Groups[1].Value) ms" }
  $mfk = [regex]::Match($line, 'fgKept=(\w+)')
  if (-not $mfk.Success) { $f += "B 起包行没有 fgKept 读数" }
  elseif ($mfk.Groups[1].Value -ne "True") { $f += "B 起包抢了前台（fgKept=$($mfk.Groups[1].Value)）" }
  $mof = [regex]::Match($line, 'offscreen=(\w+)')
  if (-not $mof.Success) { $f += "B 起包行没有 offscreen 读数" }
  elseif ($mof.Groups[1].Value -ne "True") { $f += "B 起包没有挪出屏幕（offscreen=$($mof.Groups[1].Value)）" }
  return $f
}

# 段 C（P-92 / P-95）：队列状态判据由 `probe-ab.mjs` 判，这里只判它的**出口**。
# 为什么单判出口：探针自己打印 PASS/FAIL 行，抓 stdout 正则一改文案就静默失灵；
# 退出码 + JSON 汇总是硬口径。条数也要判——「断言被删掉几条」时 exit 仍然是 0。
# 条数只在探针里声明一次（EXPECTED_CHECKS → JSON 的 expect），本脚本读它比对，
# 不再留一份手写默认值：两个数字就是两个真相，加一条判据忘改一处不是红错就是绿假。
function Read-QueueProbe([string]$jsonPath, [int]$exitCode, [string]$line) {
  $state = @{ exit = $exitCode; total = -1; failed = -1; expect = -1; json = $jsonPath; line = $line }
  if ($jsonPath -and (Test-Path -LiteralPath $jsonPath)) {
    try {
      $j = Get-Content -LiteralPath $jsonPath -Raw -Encoding utf8 | ConvertFrom-Json
      $state.total = [int]$j.total
      $state.failed = [int]$j.failed
      # 老探针没有 expect 字段：留 0，由 Test-QueueProbe 判「条数真源缺失」。
      $state.expect = if ($null -ne $j.expect) { [int]$j.expect } else { 0 }
    } catch {
      $state.total = -1
      $state.failed = -1
      $state.expect = -1
    }
  }
  return $state
}

# 段 C / 段 D 共用：两支探针的 JSON 结构相同（total / expect / failed），判定也同一套。
# `$tag` 只影响报错前缀，让「哪一段红了」在输出里一眼可辨。
function Test-QueueProbe($q, [string]$tag = "C") {
  if ($null -eq $q) { return @("$tag 段没跑（没有读数）") }
  $f = @()
  if (-not $q.json -or -not (Test-Path -LiteralPath $q.json)) {
    $f += "$tag 段没有探针 JSON（探针中途崩了）"
  }
  if ([int]$q.exit -ne 0) { $f += "$tag 段探针有红（exit=$($q.exit)）" }
  if ([int]$q.expect -le 0) {
    $f += "$tag 段 JSON 没带 expect（条数真源缺失，探针版本不对）"
  } elseif ([int]$q.total -ne [int]$q.expect) {
    $f += "$tag 段条数与探针声明不符：$($q.total) 条，探针声明 $($q.expect) 条"
  }
  if ([int]$q.failed -gt 0) { $f += "$tag 段失败 $($q.failed) 条" }
  return $f
}

# ---------------------------------------------------------------- 自证：坏读数必须红，好读数 0 条
if ($SelfTest) {
  $bad = 0
  $report = { param($msg) Write-Host "[onbox-selftest] 失败：$msg"; $script:bad++ }

  $fake = Join-Path $env:TEMP "no-such-Transmutio-pack.exe"
  if (@(Test-ExePath $fake).Count -eq 0) { & $report "假路径没判红" }
  if (@(Test-ExePath "").Count -eq 0) { & $report "空路径没判红" }
  if (@(Test-ExePath $PSCommandPath).Count -ne 0) { & $report "真文件被误判红" }

  $goodA = @{ verdict = "exited"; exitMs = 1356; windowsAfter = 0 }
  if (@(Test-ThreeWinClose $goodA).Count -ne 0) { & $report "段 A 好读数被误判红" }
  $badA = @(
    @{ verdict = "alive"; exitMs = 4000; windowsAfter = 0 },
    @{ verdict = "exited"; exitMs = 99999; windowsAfter = 0 },
    @{ verdict = "exited"; exitMs = -1; windowsAfter = -1 },
    @{ verdict = "exited"; exitMs = 1356; windowsAfter = 2 }
  )
  foreach ($a in $badA) {
    if (@(Test-ThreeWinClose $a).Count -eq 0) { & $report ("段 A 坏读数没判红：" + ($a | ConvertTo-Json -Compress)) }
  }

  $goodL = "pid=175332 rect=-8000,-8000,-6920,-7320 offscreen=True visibleMs=0 visibleSamples=0 positioned=744 reclaimed=0 stolen=False fgKept=True"
  if (@(Test-LaunchLine $goodL).Count -ne 0) { & $report "段 B 好读数被误判红" }
  $badL = @(
    "pid=175332 offscreen=True visibleMs=350 visibleSamples=2 fgKept=True",
    "pid=175332 offscreen=True visibleMs=0 fgKept=False",
    "pid=175332 offscreen=False visibleMs=0 fgKept=True",
    "",
    "visibleMs=0 fgKept=True"
  )
  foreach ($l in $badL) {
    if (@(Test-LaunchLine $l).Count -eq 0) { & $report "段 B 坏读数没判红：`"$l`"" }
  }

  # 段 C：探针出口（退出码 / 条数 / 失败数 / JSON 在不在 / 条数声明）五样各喂一种坏读数，
  # 「没跑」也要红——这一段的典型失败就是根本没被调用。
  $goodQ = @{ exit = 0; total = 41; failed = 0; expect = 41; json = $PSCommandPath; line = "[probe-ab] PASS 41 条 · 失败 0" }
  if (@(Test-QueueProbe $goodQ).Count -ne 0) { & $report "段 C 好读数被误判红" }
  $badQ = @(
    @{ exit = 1; total = 41; failed = 1; expect = 41; json = $PSCommandPath },
    @{ exit = 0; total = 33; failed = 0; expect = 41; json = $PSCommandPath },
    @{ exit = 0; total = 41; failed = 2; expect = 41; json = $PSCommandPath },
    @{ exit = 0; total = 41; failed = 0; expect = 41; json = (Join-Path $env:TEMP "no-such-probe-ab.json") },
    @{ exit = 0; total = 41; failed = 0; expect = 0; json = $PSCommandPath },
    @{ exit = 0; total = 41; failed = 0; expect = $null; json = $PSCommandPath }
  )
  foreach ($q in $badQ) {
    if (@(Test-QueueProbe $q).Count -eq 0) { & $report ("段 C 坏读数没判红：" + ($q | ConvertTo-Json -Compress)) }
  }
  if (@(Test-QueueProbe $null).Count -eq 0) { & $report "段 C 没读数没判红" }

  if ($bad -gt 0) { Write-Host "[onbox-selftest] FAIL $bad 条"; exit 1 }
  Write-Host "[onbox-selftest] 通过：包路径 2 种坏输入、段 A 4 种、段 B 5 种、段 C 6 种坏读数各自判红；四组好读数 0 条 fails"
  exit 0
}

# ---------------------------------------------------------------- 前置：包必须真的在
$pre = @(Test-ExePath $Exe)
if ($pre.Count -gt 0) {
  Write-Host "[onbox] FAIL $($pre.Count) 条"
  foreach ($f in $pre) { Write-Host "  - $f" }
  if ($OutDir) {
    if (-not (Test-Path $OutDir)) { New-Item -ItemType Directory -Path $OutDir | Out-Null }
    @{ round = $Round; at = (Get-Date).ToString("o"); exe = $Exe; checks = @{}; fails = $pre; pass = $false } |
      ConvertTo-Json -Depth 6 | Set-Content -LiteralPath (Join-Path $OutDir "onbox-$Round.json") -Encoding utf8
    Write-Host "[onbox] 读数：$(Join-Path $OutDir "onbox-$Round.json")"
  }
  exit 1
}

if (-not $OutDir) { $OutDir = Join-Path $env:TEMP ("onbox-" + (Get-Date -Format "yyyyMMdd-HHmmss")) }
if (-not (Test-Path $OutDir)) { New-Item -ItemType Directory -Path $OutDir | Out-Null }
$shots = Join-Path $OutDir "shots"
if (-not (Test-Path $shots)) { New-Item -ItemType Directory -Path $shots | Out-Null }

$exeInfo = Get-Item -LiteralPath $Exe
$node = (Get-Command node -ErrorAction SilentlyContinue).Source
if (-not $node) { $node = "C:\Program Files\nodejs\node.exe" }
if (-not (Test-Path -LiteralPath $node)) { throw "找不到 node：$node" }
Write-Host "[onbox] 包：$($exeInfo.Name)  $($exeInfo.Length) B"
Write-Host "[onbox] 输出：$OutDir"

$fails = @()
$checks = [ordered]@{}

# 便携数据根：段 B / 段 C 都用它，段 C 的第一条判据还要求它「干净」。
# 这里只记录「跑的这一刻它是否已经存在」——预存在的可能是用户自己的，全程不动它，
# 并在段 C 把那一条判据标成不可用（宁可说清条件不足，也不把脏现场测成干净）。
$dataDir = Join-Path ([IO.Path]::GetDirectoryName($Exe)) "data"
$dataPreexisting = Test-Path -LiteralPath $dataDir

# ---------------------------------------------------------------- 段 A：三窗全关
Write-Host "`n[onbox] A/3 三窗全关（probe67，全打顶层窗口）"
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
$fails += @(Test-ThreeWinClose $a -budgetMs $ThreeWinBudgetMs)

# ---------------------------------------------------------------- 段 B：界面矩阵（跟随系统 + 26 屏）
Write-Host "`n[onbox] B/3 起包（屏幕外）→ 跟随系统 → 26 屏"
$bpid = 0
try {
  $launch = & pwsh -NoProfile -File (Join-Path $audit "launch-behind.ps1") -Exe $Exe -Wait 14 -Keep -Width 1067 -Height 645 2>&1
  $launch | ForEach-Object { Write-Host "    $_" }
  $lline = ($launch | Where-Object { "$_" -match '^pid=(\d+)' } | Select-Object -First 1)
  if ($lline) { $bpid = [int]([regex]::Match("$lline", 'pid=(\d+)').Groups[1].Value) }
  $fails += @(Test-LaunchLine "$lline")
  if ($bpid -gt 0) {
    $checks["launch"] = @{
      pid = $bpid
      visibleMs = [int]([regex]::Match("$lline", 'visibleMs=(\d+)').Groups[1].Value)
      fgKept = [regex]::Match("$lline", 'fgKept=(\w+)').Groups[1].Value
    }
  }
  if ($bpid -le 0) { throw "起包没拿到 pid，后面两段无法进行" }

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
catch {
  $fails += "B 段异常中止：$($_.Exception.Message)"
}
finally {
  if ($bpid -gt 0) {
    Write-Host "`n[onbox] 收尾：关窗（close-window.ps1，pid=$bpid）"
    $cw = & pwsh -NoProfile -File (Join-Path $audit "close-window.ps1") -ProcessId $bpid 2>&1
    $cw | ForEach-Object { Write-Host "    $_" }
    $checks["close"] = @{ line = "$($cw | Select-Object -Last 1)" }
    Start-Sleep -Milliseconds 600
    if (Get-Process -Id $bpid -ErrorAction SilentlyContinue) { $fails += "B 收尾关窗后实例 $bpid 还在（close-window 超时）" }
    # 段 B 起包写过数据根：清掉它，段 C 才有「干净数据根」可言（预存在的不动）
    if (-not $KeepData -and -not $dataPreexisting -and (Test-Path -LiteralPath $dataDir)) {
      [IO.Directory]::Delete($dataDir, $true)
      Write-Host "[onbox]    已清段 B 数据根：$dataDir"
    }
  }
}

# ---------------------------------------------------------------- 段 C：队列状态（probe-ab，独立实例）
# 为什么另起一个实例：`probe-ab` 的第一条判据是「干净数据根首跑不暂停」（DT-2521 的反证），
# 复用段 B 那个跑过任务、切过尺寸的实例，这条判据直接失效——测出来的「干净」是假的。
# 跑完把它用过的便携数据根删掉，下一次体检才还是干净数据根（`-KeepData` 保留）。
Write-Host "`n[onbox] C/3 队列状态（probe-ab，独立实例，条数按探针 JSON 的 expect）"
$samplePath = $Sample
if (-not $samplePath) {
  $samplePath = Join-Path (Split-Path (Split-Path $audit -Parent) -Parent) "samples\app-done.png"
}
$jsonAb = Join-Path $OutDir "probe-ab.json"
$abOut = Join-Path $OutDir "probe-ab-out"
if (-not (Test-Path -LiteralPath $abOut)) { New-Item -ItemType Directory -Path $abOut | Out-Null }
if ($dataPreexisting -and (Test-Path -LiteralPath $dataDir)) {
  # 段 B 起包就会写这个目录；预存在说明这一轮的「干净数据根」前提不成立
  $fails += "C 段起包前数据根已存在（干净首跑判据本轮不可用）：$dataDir"
}
$cpid = 0
if (-not (Test-Path -LiteralPath $samplePath)) {
  $checks["queueProbe"] = @{ exit = -1; total = -1; failed = -1; expect = -1; json = $jsonAb; line = "" }
  $fails += "C 段缺样本图：$samplePath"
} else {
  try {
    $launchC = & pwsh -NoProfile -File (Join-Path $audit "launch-behind.ps1") -Exe $Exe -Wait 14 -Keep -Width 1080 -Height 680 2>&1
    $launchC | ForEach-Object { Write-Host "    $_" }
    $lcline = ($launchC | Where-Object { "$_" -match '^pid=(\d+)' } | Select-Object -First 1)
    $fails += @(Test-LaunchLine "$lcline")
    if ($lcline) { $cpid = [int]([regex]::Match("$lcline", 'pid=(\d+)').Groups[1].Value) }
    if ($cpid -le 0) { throw "起包没拿到 pid" }

    $pab = & $node (Join-Path $audit "probe-ab.mjs") --sample $samplePath --outdir $abOut --json $jsonAb 2>&1
    $codeAb = $LASTEXITCODE
    $pab | ForEach-Object { Write-Host "    $_" }
    $abLine = ($pab | Where-Object { "$_" -match '^\[probe-ab\]' } | Select-Object -Last 1)
    $checks["queueProbe"] = Read-QueueProbe $jsonAb $codeAb "$abLine"
    $fails += @(Test-QueueProbe $checks["queueProbe"])
  }
  catch {
    $checks["queueProbe"] = @{ exit = -1; total = -1; failed = -1; expect = -1; json = $jsonAb; line = "" }
    $fails += "C 段异常中止：$($_.Exception.Message)"
  }
  finally {
    if ($cpid -gt 0) {
      Write-Host "`n[onbox] 收尾：关窗（close-window.ps1，pid=$cpid）"
      $cwC = & pwsh -NoProfile -File (Join-Path $audit "close-window.ps1") -ProcessId $cpid 2>&1
      $cwC | ForEach-Object { Write-Host "    $_" }
      Start-Sleep -Milliseconds 600
      if (Get-Process -Id $cpid -ErrorAction SilentlyContinue) { $fails += "C 收尾关窗后实例 $cpid 还在" }
    }
    # 数据根清理：起包前就存在的不动（可能是用户自己的），本次新建的删掉
    if (-not $KeepData -and -not $dataPreexisting -and (Test-Path -LiteralPath $dataDir)) {
      $files = @(Get-ChildItem -LiteralPath $dataDir -Recurse -File -ErrorAction SilentlyContinue).Count
      $bytes = (Get-ChildItem -LiteralPath $dataDir -Recurse -File -ErrorAction SilentlyContinue |
        Measure-Object -Property Length -Sum).Sum
      [IO.Directory]::Delete($dataDir, $true)
      if (Test-Path -LiteralPath $dataDir) { $fails += "C 段数据根没删掉：$dataDir" }
      else { Write-Host "[onbox]    已删段 C 数据根：$files 个文件 / $bytes B" }
    } elseif ($dataPreexisting) {
      Write-Host "[onbox]    数据根起包前已存在，不删：$dataDir（干净数据根判据本轮不可用）"
    }
  }
}

# ---------------------------------------------------------------- 段 D：通知空档（probe-notify-empty，独立实例）
# 为什么另起一个实例：通知事实行的「还没有跑完过整批任务」档只能在**跑任务之前**读到，
# 而段 C 的 probe-ab 一进去就入队。段 C 收尾时已经把这个数据根删掉，这里起包必然是干净的；
# 若起包前它又存在（上一轮的 `-KeepData` 或用户自己的数据），这一段的空档判据就不可用，
# 按「条件不足」坦白记一条，不把脏现场测成空档。
Write-Host "`n[onbox] D/4 通知空档（probe-notify-empty，干净数据根，跑任务之前读那一行）"
$jsonEmpty = Join-Path $OutDir "probe-notify-empty.json"
if (-not $dataPreexisting -and (Test-Path -LiteralPath $dataDir)) {
  # 段 C 应该已经把它删干净；还在说明那一段的清理没成事，别在这里复用脏根
  [IO.Directory]::Delete($dataDir, $true)
  Write-Host "[onbox]    段 D 起包前清掉残留数据根：$dataDir"
}
if ($dataPreexisting -and (Test-Path -LiteralPath $dataDir)) {
  $checks["notifyEmpty"] = @{ exit = -1; total = -1; failed = -1; expect = -1; json = $jsonEmpty; line = "" }
  $fails += "D 段起包前数据根已存在（通知空档判据本轮不可用）：$dataDir"
} else {
  $dpid = 0
  try {
    $launchD = & pwsh -NoProfile -File (Join-Path $audit "launch-behind.ps1") -Exe $Exe -Wait 14 -Keep -Width 1080 -Height 680 2>&1
    $launchD | ForEach-Object { Write-Host "    $_" }
    $ldline = ($launchD | Where-Object { "$_" -match '^pid=(\d+)' } | Select-Object -First 1)
    $fails += @(Test-LaunchLine "$ldline")
    if ($ldline) { $dpid = [int]([regex]::Match("$ldline", 'pid=(\d+)').Groups[1].Value) }
    if ($dpid -le 0) { throw "起包没拿到 pid" }

    $pem = & $node (Join-Path $audit "probe-notify-empty.mjs") --json $jsonEmpty --round "$Round-empty" 2>&1
    $codeEm = $LASTEXITCODE
    $pem | ForEach-Object { Write-Host "    $_" }
    $emLine = ($pem | Where-Object { "$_" -match '^\[probe-notify-empty\]' } | Select-Object -Last 1)
    $checks["notifyEmpty"] = Read-QueueProbe $jsonEmpty $codeEm "$emLine"
    $fails += @(Test-QueueProbe $checks["notifyEmpty"] "D")
  }
  catch {
    $checks["notifyEmpty"] = @{ exit = -1; total = -1; failed = -1; expect = -1; json = $jsonEmpty; line = "" }
    $fails += "D 段异常中止：$($_.Exception.Message)"
  }
  finally {
    if ($dpid -gt 0) {
      Write-Host "`n[onbox] 收尾：关窗（close-window.ps1，pid=$dpid）"
      $cwD = & pwsh -NoProfile -File (Join-Path $audit "close-window.ps1") -ProcessId $dpid 2>&1
      $cwD | ForEach-Object { Write-Host "    $_" }
      Start-Sleep -Milliseconds 600
      if (Get-Process -Id $dpid -ErrorAction SilentlyContinue) { $fails += "D 收尾关窗后实例 $dpid 还在" }
    }
    if (-not $KeepData -and -not $dataPreexisting -and (Test-Path -LiteralPath $dataDir)) {
      $filesD = @(Get-ChildItem -LiteralPath $dataDir -Recurse -File -ErrorAction SilentlyContinue).Count
      $bytesD = (Get-ChildItem -LiteralPath $dataDir -Recurse -File -ErrorAction SilentlyContinue |
        Measure-Object -Property Length -Sum).Sum
      [IO.Directory]::Delete($dataDir, $true)
      if (Test-Path -LiteralPath $dataDir) { $fails += "D 段数据根没删掉：$dataDir" }
      else { Write-Host "[onbox]    已删段 D 数据根：$filesD 个文件 / $bytesD B" }
    }
  }
}

# ---------------------------------------------------------------- 汇总
$report2 = [ordered]@{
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
$report2 | ConvertTo-Json -Depth 8 | Set-Content -LiteralPath $jsonPath -Encoding utf8

Write-Host ""
if ($fails.Count -eq 0) {
  Write-Host "[onbox] PASS 三窗全关 exitMs=$($a.exitMs) ms｜跟随系统 4 步 + 26 屏全绿｜队列状态 $($checks['queueProbe'].total) 条全绿｜通知空档 $($checks['notifyEmpty'].total) 条全绿｜全程屏幕外（visibleMs=$($checks['launch'].visibleMs), fgKept=$($checks['launch'].fgKept)）"
  Write-Host "[onbox] 读数：$jsonPath"
  exit 0
}
Write-Host "[onbox] FAIL $($fails.Count) 条"
foreach ($f in $fails) { Write-Host "  - $f" }
Write-Host "[onbox] 读数：$jsonPath"
exit 1
