@echo off
setlocal EnableDelayedExpansion
cd /d "%~dp0"
set OUT=test-results.txt
echo Clara AI service test - %date% %time% > %OUT%
echo.

echo === STEP 1: offline tests ===
echo === STEP 1: offline tests === >> %OUT%
call npm test > t1.tmp 2>&1
findstr /R /C:"tests [0-9]" /C:"pass [0-9]" /C:"fail [0-9]" t1.tmp
findstr /R /C:"tests [0-9]" /C:"pass [0-9]" /C:"fail [0-9]" t1.tmp >> %OUT%
findstr /C:"not ok" t1.tmp >> %OUT%
echo.

echo === STEP 2: service on localhost with the contract examples ===
echo === STEP 2: service on localhost === >> %OUT%
set PORT=8791
set AI_SERVICE_KEY=clara-test-key-%RANDOM%%RANDOM%%RANDOM%%RANDOM%
set DEMO_FIXTURES=true
set MOCK_SCAN=true
powershell -NoProfile -ExecutionPolicy Bypass -File kill-port.ps1 -Port 8791
start "clara-service-test" /min cmd /c "npm run service > service.tmp 2>&1"
powershell -NoProfile -ExecutionPolicy Bypass -File check-contract.ps1 > t2.tmp 2>&1
type t2.tmp
type t2.tmp >> %OUT%
powershell -NoProfile -ExecutionPolicy Bypass -File kill-port.ps1 -Port 8791
set DEMO_FIXTURES=
set MOCK_SCAN=
echo.

echo === STEP 3: real Gemini scan + product search ===
echo === STEP 3: real Gemini ===  >> %OUT%
set PHOTO=%~1
if "%PHOTO%"=="" set PHOTO=test.jpg
if not exist "%PHOTO%" (
  echo photo not found: %PHOTO%
  echo photo not found: %PHOTO% >> %OUT%
) else (
  call npm run scan-demo -- "%PHOTO%" --products > t3.tmp 2>&1
  type t3.tmp
  type t3.tmp >> %OUT%
)

del t1.tmp t2.tmp t3.tmp service.tmp 2>nul
echo.
echo Done. Everything above is also saved in %OUT%
echo Send me that file's content.
endlocal
