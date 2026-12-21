param([string]$Names = "")
Add-Type -ErrorAction SilentlyContinue @"
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
public class WFind {
  public delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc cb, IntPtr l);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] public static extern int GetWindowTextLength(IntPtr h);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int c);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  public static IntPtr First(uint[] pids) {
    IntPtr found = IntPtr.Zero;
    EnumWindows(delegate(IntPtr h, IntPtr l) {
      uint p; GetWindowThreadProcessId(h, out p);
      foreach (uint q in pids) {
        if (q == p && IsWindowVisible(h) && GetWindowTextLength(h) > 0) { found = h; return false; }
      }
      return true;
    }, IntPtr.Zero);
    return found;
  }
}
"@
$list = ($Names -split ",") | Where-Object { $_ }
if (-not $list) { Write-Output "noname"; exit }
for ($i = 0; $i -lt 16; $i++) {
  $procs = Get-Process -Name $list -ErrorAction SilentlyContinue
  if ($procs) {
    $pids = @($procs | ForEach-Object { [uint32]$_.Id })
    $h = [WFind]::First($pids)
    if ($h -ne [IntPtr]::Zero) {
      if ([WFind]::IsIconic($h)) { [WFind]::ShowWindow($h, 9) | Out-Null }
      [WFind]::ShowWindow($h, 5) | Out-Null
      [WFind]::SetForegroundWindow($h) | Out-Null
      Write-Output ("ok|" + $h)
      exit
    }
  }
  Start-Sleep -Milliseconds 500
}
Write-Output "nohwnd"