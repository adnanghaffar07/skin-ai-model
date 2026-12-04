@echo off
cd /d "%~dp0"
echo.
echo Testing every photo in test-photos with the scan model (the one in .env).
echo Each photo is one paid call, about 3 seconds each. Do not close this window.
echo.
call npm run photos:check -- test-photos
if exist test-photos-real (
  echo.
  echo ===== Your own photos: test-photos-real =====
  call npm run photos:check -- test-photos-real
)
echo.
echo Done. Send the printed results to Claude. Results are saved in each folder as results.csv.
pause
