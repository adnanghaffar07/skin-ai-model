@echo off
cd /d "%~dp0"
echo.
echo Download more test photos (FairFace, free, CC BY 4.0). Photos you already have are kept.
echo Photos are balanced across 7 race groups. More photos per group = a stronger test.
echo.
echo   14 per group =  98 photos total
echo   20 per group = 140 photos total
echo   30 per group = 210 photos total
echo.
set /p N=How many photos per race group? (6 to 30, press Enter for 14): 
if "%N%"=="" set N=14
call npm run photos:get -- %N%
echo.
echo Next step: run photos-2-test-all.bat
pause
