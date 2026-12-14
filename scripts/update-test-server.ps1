# 用已推送到 origin 的当前提交更新测试服务器，并重启 PM2 的 rts-web。
# 用法：npm run update:test
# 测试服务器：root@39.106.250.199  /www/wwwroot/rts-web/app
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

$sshTarget = 'root@39.106.250.199'
$app = '/www/wwwroot/rts-web/app'

Write-Output 'fetch origin'
git fetch origin
if ($LASTEXITCODE -ne 0) { throw 'git fetch origin 失败' }

$head = (git rev-parse HEAD).Trim()
if ($LASTEXITCODE -ne 0) { throw 'git rev-parse HEAD 失败' }
$short = (git rev-parse --short HEAD).Trim()
$subject = (git log -1 --format='%s' $head).Trim()
$onRemote = git branch -r --contains $head
if ($LASTEXITCODE -ne 0) { throw '无法确认提交是否已在 origin 上' }
if (-not $onRemote) {
  throw "提交 $short 还没在 origin 上。先推送仓库，再更新测试服务器。"
}

$dirtyText = git status --porcelain
if ($LASTEXITCODE -ne 0) { throw 'git status 失败' }
$dirty = @()
if ($dirtyText) { $dirty = @($dirtyText) }
$blocked = @()
foreach ($line in $dirty) {
  if ($line.Length -lt 4) { continue }
  $path = $line.Substring(3).Trim().Trim('"')
  if ($path -notmatch '^(server/data/|server/data-debug/)') {
    $blocked += $path
  }
}
if ($blocked.Count -gt 0) {
  Write-Output '这些未提交改动不会进入发布包，已停止：'
  $blocked | ForEach-Object { Write-Output "  $_" }
  throw '先提交并推送代码，或把改动移开后再更新测试服务器。'
}
if ($dirty.Count -gt 0) {
  Write-Output 'server/data 有本地改动，不会上传，服务器上的对局数据会保留。'
}

$archive = Join-Path $env:TEMP "rts-web-$short.tgz"
Write-Output "archive $short $subject"
if (Test-Path $archive) { Remove-Item $archive -Force }
git archive --format=tar.gz -o $archive HEAD
if ($LASTEXITCODE -ne 0) { throw 'git archive 失败' }

Write-Output "upload $archive"
scp -o BatchMode=yes -o ConnectTimeout=20 $archive "${sshTarget}:/tmp/rts-web-$short.tgz"
if ($LASTEXITCODE -ne 0) { throw '上传到测试服务器失败' }

$remote = @"
set -euo pipefail
APP='$app'
SHORT='$short'
rm -rf /tmp/rts-release
mkdir -p /tmp/rts-release
tar -xzf /tmp/rts-web-`$SHORT.tgz -C /tmp/rts-release
old_lock=""
if [ -f "`$APP/package-lock.json" ]; then
  old_lock=`$(sha256sum "`$APP/package-lock.json" | awk '{print `$1}')
fi
rsync -a --delete \
  --exclude "server/data/" \
  --exclude "server/data-debug/" \
  --exclude "node_modules/" \
  --exclude "server/node_modules/" \
  --exclude "logs/" \
  --exclude "*.log" \
  --exclude "deploy/" \
  --exclude "start.mjs" \
  --exclude "docs/DEPLOY.md" \
  --exclude "checks/" \
  /tmp/rts-release/ "`$APP/"
test -f "`$APP/start.mjs"
test -f "`$APP/deploy/ecosystem.config.cjs"
test -d "`$APP/server/data"
new_lock=""
if [ -f "`$APP/package-lock.json" ]; then
  new_lock=`$(sha256sum "`$APP/package-lock.json" | awk '{print `$1}')
fi
if [ "`$old_lock" != "`$new_lock" ]; then
  echo "package-lock changed, npm ci"
  npm ci --omit=dev --prefix "`$APP"
fi
pm2 restart rts-web
ok=0
for i in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15 16 17 18 19 20 21 22 23 24 25 26 27 28 29 30; do
  if curl -fsS http://127.0.0.1:3060/api/health >/tmp/rts-health.json 2>/dev/null; then
    ok=1
    break
  fi
  sleep 0.5
done
if [ "`$ok" != 1 ]; then
  echo HEALTH_FAIL
  pm2 logs rts-web --err --lines 40 --nostream || true
  exit 1
fi
echo HEALTH_OK
cat /tmp/rts-health.json
echo
echo DEPLOYED=`$SHORT
"@
$remote = $remote -replace "`r", ""
$remote | ssh -o BatchMode=yes -o ConnectTimeout=20 $sshTarget bash -s
if ($LASTEXITCODE -ne 0) { throw "测试服务器更新失败，exit $LASTEXITCODE" }
Write-Output "测试服务器已更新到 $short"
