param([switch]$Quiet)
$ErrorActionPreference = 'Stop'
$sig = @'
using System;
using System.Runtime.InteropServices;
public class ETDev {
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
  public static extern IntPtr CreateFileW(string name, int access, int share, IntPtr sec, int disp, int flags, IntPtr tmpl);
  [DllImport("kernel32.dll", SetLastError = true)]
  public static extern bool DeviceIoControl(IntPtr h, uint code, IntPtr inBuf, int inSize, IntPtr outBuf, int outSize, out int ret, IntPtr ov);
  [DllImport("kernel32.dll", SetLastError = true)]
  public static extern bool CloseHandle(IntPtr h);
}
'@
try {
  Add-Type -TypeDefinition $sig -ErrorAction Stop
  $h = [ETDev]::CreateFileW('\\.\ETALIENSHAT', -1073741824, 3, [IntPtr]::Zero, 3, 0, [IntPtr]::Zero)
  $errOpen = [Runtime.InteropServices.Marshal]::GetLastWin32Error()
  if ($h.ToInt64() -eq -1) {
    Write-Output ('{"ok":false,"stage":"open","openErr":' + $errOpen + '}')
    exit 0
  }
  $buf = [Runtime.InteropServices.Marshal]::AllocHGlobal(4)
  $ret = 0
  $ok = [ETDev]::DeviceIoControl($h, 0x216890, [IntPtr]::Zero, 0, $buf, 4, [ref]$ret, [IntPtr]::Zero)
  $errIoctl = [Runtime.InteropServices.Marshal]::GetLastWin32Error()
  $val = [Runtime.InteropServices.Marshal]::ReadInt32($buf)
  [Runtime.InteropServices.Marshal]::FreeHGlobal($buf)
  [ETDev]::CloseHandle($h) | Out-Null
  $okStr = if ($ok) { 'true' } else { 'false' }
  Write-Output ('{"ok":true,"stage":"ioctl","ioctl":' + $okStr + ',"ret":' + $ret + ',"ioctlErr":' + $errIoctl + ',"val":' + $val + '}')
} catch {
  $m = $_.Exception.Message -replace '"', '\"'
  Write-Output ('{"ok":false,"stage":"error","openErr":-1,"message":"' + $m + '"}')
}