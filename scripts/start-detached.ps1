$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$launcher = Join-Path $PSScriptRoot 'run-server.cmd'
$listening = Get-NetTCPConnection -LocalPort 3000 -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1
if ($listening) {
  Write-Output "port 3000 already listening pid=$($listening.OwningProcess)"
  exit 0
}
$result = Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{
  CommandLine = "cmd.exe /c `"$launcher`""
  CurrentDirectory = $root
}
if ($result.ReturnValue -ne 0) {
  throw "Win32_Process.Create failed: $($result.ReturnValue)"
}
Write-Output "started pid=$($result.ProcessId)"
