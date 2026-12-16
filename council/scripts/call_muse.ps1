# Opens the Muse app window on the desktop and sends Nori a message (used by the council server
# when the owner opens the meeting room). ASCII only: Windows PowerShell 5.1 reads scripts as ANSI.
# Inputs (environment): KEMY_MUSE_MESSAGE (required), KEMY_MUSE_SHORTCUT (default: Desktop\Muse.lnk),
#   KEMY_MUSE_LOG (optional log file), KEMY_MUSE_NOSEND=1 (type only, do not press Enter; for testing)
$ErrorActionPreference = 'Stop'
function Log($s) { if ($env:KEMY_MUSE_LOG) { Add-Content -Path $env:KEMY_MUSE_LOG -Value ((Get-Date -Format s) + ' ' + $s) -Encoding UTF8 }; $s }

$msg = $env:KEMY_MUSE_MESSAGE
if (-not $msg) { Log 'no message'; exit 1 }
$lnk = $env:KEMY_MUSE_SHORTCUT
if (-not $lnk) { $lnk = Join-Path ([Environment]::GetFolderPath('Desktop')) 'Muse.lnk' }

# A locked screen cannot receive clicks or keys
if (Get-Process LogonUI -ErrorAction SilentlyContinue) { Log 'skipped: screen is locked'; exit 2 }

Add-Type -AssemblyName System.Windows.Forms
Add-Type @'
using System; using System.Text; using System.Runtime.InteropServices;
public class MuseWin {
  public delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc f, IntPtr l);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int c);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint f, uint dx, uint dy, uint d, UIntPtr e);
  [DllImport("user32.dll")] public static extern void keybd_event(byte k, byte s, uint f, UIntPtr e);
  public struct RECT { public int Left, Top, Right, Bottom; }
  // Prefer a window whose title ends with the chat name, then any window titled with "Muse"
  public static IntPtr Find(string first, string second) {
    IntPtr a = IntPtr.Zero, b = IntPtr.Zero;
    EnumWindows((h, l) => {
      if (!IsWindowVisible(h)) return true;
      var sb = new StringBuilder(512); GetWindowText(h, sb, 512); var t = sb.ToString();
      if (a == IntPtr.Zero && t.EndsWith(first)) a = h;
      if (b == IntPtr.Zero && t.Contains(second)) b = h;
      return true;
    }, IntPtr.Zero);
    return a != IntPtr.Zero ? a : b;
  }
}
'@
[MuseWin]::SetProcessDPIAware() | Out-Null
$nori = -join [char[]](0x30CE, 0x30EA)

$h = [MuseWin]::Find($nori, 'Muse')
if ($h -eq [IntPtr]::Zero) {
  Start-Process explorer.exe ('"' + $lnk + '"')
  # The PC can be slow: wait up to 90 s for the chat to finish loading (its title then ends with the chat name)
  for ($i = 0; $i -lt 90; $i++) {
    Start-Sleep -Seconds 1
    $h = [MuseWin]::Find($nori, '@@none@@')
    if ($h -ne [IntPtr]::Zero) { break }
  }
  if ($h -eq [IntPtr]::Zero) { Log 'failed: Muse window did not appear'; exit 3 }
  Start-Sleep -Seconds 5
}

if ([MuseWin]::IsIconic($h)) { [MuseWin]::ShowWindow($h, 9) | Out-Null; Start-Sleep -Milliseconds 800 }
# Pressing Alt lets a background program bring a window to the front
[MuseWin]::keybd_event(0x12, 0, 0, [UIntPtr]::Zero); [MuseWin]::keybd_event(0x12, 0, 2, [UIntPtr]::Zero)
[MuseWin]::SetForegroundWindow($h) | Out-Null
Start-Sleep -Milliseconds 800

# Click the message box at the bottom of the chat column
$r = New-Object MuseWin+RECT
[MuseWin]::GetWindowRect($h, [ref]$r) | Out-Null
$x = [int]($r.Left + ($r.Right - $r.Left) * 0.3)
$y = $r.Bottom - 55
[MuseWin]::SetCursorPos($x, $y) | Out-Null
Start-Sleep -Milliseconds 200
[MuseWin]::mouse_event(0x0002, 0, 0, 0, [UIntPtr]::Zero); Start-Sleep -Milliseconds 60
[MuseWin]::mouse_event(0x0004, 0, 0, 0, [UIntPtr]::Zero)
Start-Sleep -Milliseconds 500

# Paste through the clipboard (typing Japanese with SendKeys is unreliable), then put the old clipboard back
$old = $null
try { $old = Get-Clipboard -Raw } catch {}
Set-Clipboard -Value $msg
[System.Windows.Forms.SendKeys]::SendWait('^a')
[System.Windows.Forms.SendKeys]::SendWait('^v')
Start-Sleep -Milliseconds 700
if ($env:KEMY_MUSE_NOSEND -ne '1') { [System.Windows.Forms.SendKeys]::SendWait('{ENTER}') }
Start-Sleep -Milliseconds 500
if ($old) { Set-Clipboard -Value $old }
Log ("sent at " + $x + ',' + $y + $(if ($env:KEMY_MUSE_NOSEND -eq '1') { ' (test, not sent)' } else { '' }))
