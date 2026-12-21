param([string]$Cfg = '', [string]$StateFile = '')
$ErrorActionPreference = 'Stop'
$base = Split-Path -Parent $MyInvocation.MyCommand.Path
if (-not $Cfg) { $Cfg = Join-Path $base 'etengine.cfg' }
if (-not $StateFile) { $StateFile = Join-Path $base 'etengine.state' }
$dir = Join-Path $base 'etalien'
$env:PATH = $dir + ';' + $env:PATH
Set-Location $dir
function Write-State([string]$s) { try { $s | Out-File -FilePath $StateFile -Encoding UTF8 -NoNewline } catch {} }
Write-State 'booting'
$sig = @'
using System;
using System.Runtime.InteropServices;
public class ETENG {
  [DllImport("Redirector.dll", CallingConvention = CallingConvention.Cdecl)] public static extern int InitEngine();
  [DllImport("Redirector.dll", CallingConvention = CallingConvention.Cdecl)] public static extern int StartEngine(IntPtr cfg);
  [DllImport("Redirector.dll", CallingConvention = CallingConvention.Cdecl)] public static extern int StopEngine();
  public static int Start(string path) {
    byte[] b = System.Text.Encoding.UTF8.GetBytes(path);
    IntPtr p = Marshal.AllocHGlobal(b.Length + 1);
    Marshal.Copy(b, 0, p, b.Length);
    Marshal.WriteByte(p, b.Length, 0);
    int r = StartEngine(p);
    Marshal.FreeHGlobal(p);
    return r;
  }
}
'@
try {
  Add-Type -TypeDefinition $sig
  $i = [ETENG]::InitEngine()
  $s = [ETENG]::Start($Cfg)
  Write-State ("running Init=$i Start=$s")
  if ($s -ne 0) { Write-State ("failed Init=$i Start=$s"); exit 1 }
  while ($true) {
    Start-Sleep -Seconds 2
    if (Test-Path ($StateFile + '.stop')) { Remove-Item ($StateFile + '.stop') -Force -ErrorAction SilentlyContinue; break }
  }
  $t = [ETENG]::StopEngine()
  Write-State ("stopped Stop=$t")
} catch {
  Write-State ("error " + $_.Exception.Message)
  exit 1
}