Add-Type -AssemblyName System.Core
$code = @"
using System; using System.Text; using System.Runtime.InteropServices;
public class DlgFill {
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc cb, IntPtr p);
  public delegate bool EnumProc(IntPtr h, IntPtr p);
  [DllImport("user32.dll")] public static extern bool EnumChildWindows(IntPtr parent, EnumProc cb, IntPtr p);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern int GetDlgCtrlID(IntPtr h);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern IntPtr SendMessage(IntPtr h, uint msg, IntPtr w, string l);
  [DllImport("user32.dll")] public static extern IntPtr SendMessage(IntPtr h, uint msg, IntPtr w, IntPtr l);
  [DllImport("user32.dll")] public static extern bool IsWindow(IntPtr h);
  public static IntPtr FindDlg(uint pid, string cls) {
    IntPtr found = IntPtr.Zero;
    EnumWindows((h, p) => { uint q; GetWindowThreadProcessId(h, out q);
      if (q == pid) { var c = new StringBuilder(64); GetClassName(h, c, 64); if (c.ToString() == cls) { found = h; return false; } }
      return true; }, IntPtr.Zero);
    return found;
  }
  public static IntPtr FindChild(IntPtr parent, string cls, int id) {
    IntPtr found = IntPtr.Zero;
    EnumChildWindows(parent, (h, p) => { var c = new StringBuilder(128); GetClassName(h, c, 128);
      if (c.ToString() == cls && GetDlgCtrlID(h) == id) { found = h; return false; } return true; }, IntPtr.Zero);
    return found;
  }
  public static void SetText(IntPtr h, string s) { SendMessage(h, 0x000C, IntPtr.Zero, s); }
  public static void Click(IntPtr h) { SendMessage(h, 0x00F5, IntPtr.Zero, IntPtr.Zero); }
}
"@
Add-Type -TypeDefinition $code -Language CSharp
$pid_ = (Get-Process Transmutio* | Select-Object -First 1).Id
$dlg = [DlgFill]::FindDlg([uint32]$pid_, "#32770")
if ($dlg -eq [IntPtr]::Zero) { "未找到对话框"; exit 1 }
$edit = [DlgFill]::FindChild($dlg, "Edit", 1148)
$ok = [DlgFill]::FindChild($dlg, "Button", 1)
"dlg=$dlg edit=$edit ok=$ok"
[DlgFill]::SetText($edit, $env:DLGPATH)
Start-Sleep -Milliseconds 400
[DlgFill]::Click($ok)
Start-Sleep -Milliseconds 2500
"对话框已关闭: $(-not [DlgFill]::IsWindow($dlg))"
