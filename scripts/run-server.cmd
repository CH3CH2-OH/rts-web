@echo off
cd /d "%~dp0.."
if not exist logs mkdir logs
echo [%date% %time%] starting >> logs\server.log
node server\index.js >> logs\server.log 2>&1
