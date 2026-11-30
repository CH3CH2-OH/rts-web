# RTS prototype server supervisor (Windows, no extra dependencies)
#
# Runs `node server/index.js` in a loop and restarts it 5 seconds after any exit.
# Pair it with the "RTS Prototype Server" scheduled task (trigger: at logon).
# Log: appends to %TEMP%\rts-server.out.log (UTF-8).

$serverDir = $PSScriptRoot
$root = Split-Path -Parent $serverDir
$entry = Join-Path $serverDir 'index.js'
Set-Location -LiteralPath $root

$log = Join-Path $env:TEMP 'rts-server.out.log'
if (-not $env:PORT) { $env:PORT = '3000' }

# Windows PowerShell decodes native command output with the console code page (GBK here),
# which turns the server's UTF-8 Chinese log lines into mojibake. Force UTF-8 both ways.
try {
  [Console]::OutputEncoding = [Text.Encoding]::UTF8
  $OutputEncoding = [Text.Encoding]::UTF8
} catch { }

# Scheduled tasks may see a different PATH; pick node explicitly.
$nodeExe = 'C:\Program Files\nodejs\node.exe'
if (-not (Test-Path -LiteralPath $nodeExe)) {
  $cmd = Get-Command node -ErrorAction SilentlyContinue
  if ($cmd) { $nodeExe = $cmd.Source } else { $nodeExe = 'node' }
}

function Write-Log([string]$text) {
  $line = "{0} [supervisor] {1}" -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $text
  Out-File -LiteralPath $log -InputObject $line -Append -Encoding utf8
}

Write-Log ("starting: dir={0} entry={1} node={2} port={3}" -f $root, $entry, $nodeExe, $env:PORT)

while ($true) {
  Write-Log 'launch node server/index.js'
  try {
    & $nodeExe $entry *>&1 | Out-File -LiteralPath $log -Append -Encoding utf8
    Write-Log ("node exited with code {0}" -f $LASTEXITCODE)
  } catch {
    Write-Log ("launch failed: {0}" -f $_.Exception.Message)
  }
  Write-Log 'restart in 5s'
  Start-Sleep -Seconds 5
}
