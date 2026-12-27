# P-83 双包单实例判据（可重跑）：安装版与便携版同机时谁都不许把对方顶掉，
# 同一份便携数据重复启动仍然只有一个实例（后起的不建窗口、只把窗口叫到前面）。
#
# 用法（在仓库根）：
#   pwsh -NoProfile -File design\audit\probe-z1.ps1 `
#     -Installed "$env:LOCALAPPDATA\Transmutio GPL\Transmutio GPL.exe" `
#     -Portable "dist-artifacts\gpl\Transmutio GPL_2.1.0_x64-portable.exe"
#
# 全程屏幕外（走 launch-behind.ps1），不抢前台；关闭一律 WM_CLOSE，不用 Stop-Process。
param(
  [Parameter(Mandatory = $true)][string]$Installed,
  [Parameter(Mandatory = $true)][string]$Portable,
  [int]$Wait = 12
)

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$launcher = Join-Path $PSScriptRoot "launch-behind.ps1"
Add-Type -Namespace PrbZ1 -Name Win -MemberDefinition @'
[DllImport("user32.dll")] public static extern bool PostMessage(IntPtr h, uint m, IntPtr w, IntPtr l);
[DllImport("user32.dll")] public static extern bool IsWindow(IntPtr h);
'@

$results = New-Object System.Collections.Generic.List[string]
function Assert($ok, $label, $detail) {
  $tag = if ($ok) { "PASS" } else { "FAIL" }
  $line = "[$tag] $label — $detail"
  $results.Add($line) | Out-Null
  Write-Host $line
}

function Start-Behind([string]$exe) {
  $out = & $launcher -Exe $exe -Wait $Wait -Width 1200 -Height 760 -Keep 2>&1 | Out-String
  $procId = 0; $hwnd = 0; $visible = -1; $fg = ""
  if ($out -match "pid=(\d+)") { $procId = [int]$Matches[1] }
  if ($out -match "hwnd=(\d+)") { $hwnd = [int]$Matches[1] }
  if ($out -match "visibleMs=(\d+)") { $visible = [int]$Matches[1] }
  if ($out -match "fgKept=(\w+)") { $fg = $Matches[1] }
  return [pscustomobject]@{ Pid = $procId; Hwnd = $hwnd; VisibleMs = $visible; FgKept = $fg }
}

function Close-Behind([int]$procId) {
  if ($procId -le 0) { return }
  $proc = Get-Process -Id $procId -ErrorAction SilentlyContinue
  if (-not $proc) { return }
  $h = $proc.MainWindowHandle
  if ($h -ne [IntPtr]::Zero) {
    [PrbZ1.Win]::PostMessage($h, 0x0010, [IntPtr]::Zero, [IntPtr]::Zero) | Out-Null
  }
  $sw = [Diagnostics.Stopwatch]::StartNew()
  while ($sw.Elapsed.TotalSeconds -lt 30) {
    if (-not (Get-Process -Id $procId -ErrorAction SilentlyContinue)) { return }
    Start-Sleep -Milliseconds 300
  }
  Write-Host "[warn] pid=$procId 30 s 内没退出（可能被关闭链路拦住）"
}

function Alive([int]$procId) { return [bool](Get-Process -Id $procId -ErrorAction SilentlyContinue) }

# 场景 A：安装版先起，便携版后起 —— 两包各自存活、各有窗口（批 Z 修之前：便携版 hwnd=0、进程立刻消失）
$a = Start-Behind $Installed
$b = Start-Behind $Portable
Start-Sleep -Seconds 2
Assert (Alive $a.Pid) "A1 安装版在便携版起来后仍存活" "pid=$($a.Pid)"
Assert (Alive $b.Pid) "A2 便携版与安装版并存" "pid=$($b.Pid)（修之前这里必红：进程被踢掉）"
Assert ($b.Hwnd -ne 0) "A3 便携版建出了自己的窗口" "hwnd=$($b.Hwnd)"
Assert ($a.VisibleMs -le 0 -and $b.VisibleMs -le 0) "A4 两包都没在桌面露脸" "visibleMs=$($a.VisibleMs)/$($b.VisibleMs)"

# 场景 B：安装版仍在跑时，再起一个便携版 —— 同一份便携数据已经是单实例，后起的应当退出
$c = Start-Behind $Portable
Start-Sleep -Seconds 3
$portableAlive = @($b.Pid, $c.Pid) | Where-Object { Alive $_ }
Assert (-not (Alive $c.Pid)) "B1 同目录重复启动不建第二个实例" "后起 pid=$($c.Pid) 已退出"
Assert ($portableAlive.Count -eq 1) "B2 便携档仍只有一个实例" "存活=$($portableAlive -join ',')"

# 收尾：正常关闭两包
Close-Behind $b.Pid
Close-Behind $a.Pid
Start-Sleep -Seconds 1
Assert (-not (Alive $a.Pid) -and -not (Alive $b.Pid)) "C1 两包都能正常关闭" "WM_CLOSE 后均已退出"

$fail = @($results | Where-Object { $_ -like "[FAIL]*" }).Count
Write-Host ""
Write-Host ("P-83 双包单实例：{0} 项里 {1} 项不通过" -f $results.Count, $fail)
exit ([int]($fail -gt 0))
