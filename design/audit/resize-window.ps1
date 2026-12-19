param([int]$W = 1040, [int]$Ht = 720)
Add-Type -AssemblyName System.Windows.Forms
$sig = @"
using System;
using System.Runtime.InteropServices;
public class Win2 {
  [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr h, IntPtr after, int X, int Y, int cx, int cy, uint flags);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int cmd);
}
"@
if (-not ("Win2" -as [type])) { Add-Type -TypeDefinition $sig }
$p = Get-Process | Where-Object { $_.ProcessName -like "Transmutio*" } | Select-Object -First 1
if (-not $p) { throw "Transmutio 未运行" }
$p.Refresh(); $hw = $p.MainWindowHandle
if ($hw -eq 0) { throw "拿不到主窗口句柄" }
[Win2]::ShowWindow($hw, 9) | Out-Null
Start-Sleep -Milliseconds 250
[Win2]::SetWindowPos($hw, [IntPtr]::Zero, 40, 40, $W, $Ht, 6) | Out-Null
Start-Sleep -Milliseconds 800
"wanted ${W}x${Ht}  hwnd=$hw"
