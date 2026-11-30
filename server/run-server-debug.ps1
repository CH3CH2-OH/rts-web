# RTS prototype DEBUG server supervisor (Windows, no extra dependencies)
#
# 调试服：固定端口 3001，数据目录 server/data-debug（与开发服 server/data 完全隔离），
# 所以开发服用 --watch 重启、后台改配置、清库，都不会动到调试服的数据。
#
# Runs `node server/index.js --port 3001 --data server/data-debug` in a loop and
# restarts it 5 seconds after any exit.
# Log: appends to %TEMP%\rts-server-debug.out.log (UTF-8).

$serverDir = $PSScriptRoot
$root = Split-Path -Parent $serverDir
$entry = Join-Path $serverDir 'index.js'
Set-Location -LiteralPath $root

# 调试服端口与数据目录：想换地方只改这两行（数据目录相对项目根）
$debugPort = '3001'
$debugData = 'server/data-debug'
$log = Join-Path $env:TEMP 'rts-server-debug.out.log'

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

Write-Log ("starting debug: dir={0} entry={1} node={2} port={3} data={4}" -f $root, $entry, $nodeExe, $debugPort, $debugData)

while ($true) {
  Write-Log 'launch node server/index.js (debug)'
  try {
    & $nodeExe $entry --port $debugPort --data $debugData *>&1 | Out-File -LiteralPath $log -Append -Encoding utf8
    Write-Log ("node exited with code {0}" -f $LASTEXITCODE)
  } catch {
    Write-Log ("launch failed: {0}" -f $_.Exception.Message)
  }
  Write-Log 'restart in 5s'
  Start-Sleep -Seconds 5
}