param([int]$X, [int]$Y, [string]$Out, [string]$ProcName = "Transmutio GPL_1.5.2_x64-portable")
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
Add-Type @"
using System;
using System.Text;
using System.Collections.Generic;
using System.Runtime.InteropServices;
public class Spy {
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }
  public delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc cb, IntPtr l);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int c);
  [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int cx, int cy, uint flags);
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint f, uint dx, uint dy, uint d, IntPtr e);

  public static string[] Popups() {
    var res = new List<string>();
    EnumWindows((h, l) => {
      var sb = new StringBuilder(64);
      GetClassName(h, sb, 64);
      string c = sb.ToString();
      if ((c == "#32768" || c == "WebView2ContextMenu" || c.Contains("Menu")) && IsWindowVisible(h)) {
        RECT r; GetWindowRect(h, out r);
        res.Add(c + " @ " + r.Left + "," + r.Top + "," + r.Right + "," + r.Bottom);
      }
      return true;
    }, IntPtr.Zero);
    return res.ToArray();
  }
  public static void RightClick(int x, int y) {
    SetCursorPos(x, y);
    System.Threading.Thread.Sleep(60);
    mouse_event(0x0008, 0, 0, 0, IntPtr.Zero);   // rightdown
    System.Threading.Thread.Sleep(60);
    mouse_event(0x0010, 0, 0, 0, IntPtr.Zero);   // rightup
  }
}
"@
$p = Get-Process -Name $ProcName -ErrorAction SilentlyContinue | Select-Object -First 1
if (-not $p) { Write-Output "no-proc"; exit 1 }
$h = $p.MainWindowHandle
[Spy]::ShowWindow($h, 9) | Out-Null
[Spy]::SetWindowPos($h, [IntPtr]-1, 6, 6, 0, 0, 0x0001 -bor 0x0040) | Out-Null
[Spy]::SetForegroundWindow($h) | Out-Null
Start-Sleep -Milliseconds 600
$r0 = New-Object Spy+RECT
[Spy]::GetWindowRect($h, [ref]$r0) | Out-Null
$sx = $r0.Left + $X
$sy = $r0.Top + $Y
[Spy]::RightClick($sx, $sy)
Start-Sleep -Milliseconds 500
$pop = [Spy]::Popups()
Write-Output ("WINDOW @ " + $r0.Left + "," + $r0.Top + "  CLICK @" + $sx + "," + $sy)
Write-Output ("POPUPS: " + ($(if ($pop.Count) { $pop -join " | " } else { "none" })))
$r = New-Object Spy+RECT
[Spy]::GetWindowRect($h, [ref]$r) | Out-Null
$w = $r.Right - $r.Left; $ht = $r.Bottom - $r.Top
$bmp = New-Object System.Drawing.Bitmap $w, $ht
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.CopyFromScreen($r.Left, $r.Top, 0, 0, (New-Object System.Drawing.Size($w, $ht)))
$bmp.Save($Out, [System.Drawing.Imaging.ImageFormat]::Png)
$g.Dispose(); $bmp.Dispose()
Write-Output "SHOT $w x $ht @ $($r.Left),$($r.Top)"
Start-Sleep -Milliseconds 200
[Spy]::SetWindowPos($h, [IntPtr]-2, 0, 0, 0, 0, 0x0001 -bor 0x0002) | Out-Null
