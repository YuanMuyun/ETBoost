$src = 'using System;using System.Runtime.InteropServices;public static class MemTrim{[DllImport("kernel32.dll",SetLastError=true)]public static extern IntPtr OpenProcess(int a,bool b,int pid);[DllImport("kernel32.dll",SetLastError=true)]public static extern bool CloseHandle(IntPtr h);[DllImport("psapi.dll",SetLastError=true)]public static extern bool EmptyWorkingSet(IntPtr h);}'
try { Add-Type -TypeDefinition $src -ErrorAction Stop } catch { Write-Output ('0|0|0|' + $_.Exception.Message); exit }
$n = 0; $before = 0; $after = 0; $self = $PID
foreach ($p in (Get-Process)) {
  try {
    if ($p.Id -eq $self) { continue }
    if ($p.WorkingSet64 -lt 30MB) { continue }
    $h = [MemTrim]::OpenProcess(0x0100 -bor 0x1000, $false, $p.Id)
    if ($h -eq [IntPtr]::Zero) { continue }
    $b = $p.WorkingSet64
    if ([MemTrim]::EmptyWorkingSet($h)) {
      $p.Refresh()
      $a = $p.WorkingSet64
      if ($a -lt $b) { $before += $b; $after += $a; $n++ }
    }
    [MemTrim]::CloseHandle($h) | Out-Null
  } catch {}
}
Write-Output ('{0}|{1}|{2}|ok' -f $n, [math]::Round($before / 1MB), [math]::Round($after / 1MB))