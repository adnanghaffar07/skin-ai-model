@echo off
cd /d "%~dp0"
echo.
echo Download SHARP test faces (FFHQ, 512 px, free, no key needed).
echo The older FairFace photos are only 224 px, too small to judge blackheads, pores and fine lines.
echo Photos are saved in test-photos-hd. Photos you already have are kept. For testing only.
echo.
set /p N=How many photos? (1 to 100, press Enter for 30): 
if "%N%"=="" set N=30
call npm run photos:hd -- %N%
echo.
echo Next step: run photos-5-test-through-service.bat
pause
