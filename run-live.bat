@echo off
setlocal
cd /d "%~dp0"
set OUT=live-results.txt
echo Clara AI LIVE test (real Gemini + real store pages) - %date% %time% > %OUT%
set PORT=8792
set AI_SERVICE_KEY=clara-live-key-%RANDOM%%RANDOM%%RANDOM%%RANDOM%
set DEMO_FIXTURES=
set MOCK_SCAN=
set ALLOW_UNVERIFIED_INGREDIENTS=true
if not "%~1"=="" set SERVICE_BUDGET_MS=%~1
powershell -NoProfile -ExecutionPolicy Bypass -File kill-port.ps1 -Port 8792
start "clara-service-live" /min cmd /c "npm run service > service-live.tmp 2>&1"
echo Running real searches. Each call can take up to 30 seconds...
powershell -NoProfile -ExecutionPolicy Bypass -File check-contract.ps1 > live.tmp 2>&1
type live.tmp
type live.tmp >> %OUT%
echo. >> %OUT%
echo --- service log --- >> %OUT%
type service-live.tmp >> %OUT%
powershell -NoProfile -ExecutionPolicy Bypass -File kill-port.ps1 -Port 8792
del live.tmp service-live.tmp 2>nul
echo.
echo Done. Saved in %OUT% - send me that file's content.
endlocal
