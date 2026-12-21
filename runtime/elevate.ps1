param([string]$Exe, [string]$Args = '')
$ErrorActionPreference = 'Stop'
$log = Join-Path $PSScriptRoot 'elevate.log'
try {
  $list = @()
  if ($Args -and $Args.Trim().Length -gt 0) { $list = $Args.Split('|') | Where-Object { $_ -ne '' } }
  $p = Start-Process -FilePath $Exe -ArgumentList $list -Verb RunAs -PassThru -ErrorAction Stop
  ("ok pid=" + $p.Id) | Out-File -FilePath $log -Encoding utf8 -Append
} catch {
  ("err " + $_.Exception.Message) | Out-File -FilePath $log -Encoding utf8 -Append
}
