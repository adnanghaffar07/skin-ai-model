@echo off
cd /d "%~dp0"
echo.
echo BIG TEST: download more sharp faces, test ALL of them through the whole service, then print a summary.
echo Summary shows: how often the makeup/filter flag fires, how often "see a dermatologist" is set, how many areas stay unknown, and the slowest photo.
echo Photos you already have are kept. For testing only. Do not close this window.
echo.
set /p N=How many photos in total? (30 to 100, press Enter for 60): 
if "%N%"=="" set N=60
call npm run photos:hd -- %N%
echo.
echo Testing all photos (about 10 to 25 seconds each)...
call npm run photos:api -- test-photos-hd --limit 1000 > test-photos-hd\big-test-output.txt
echo.
call npm run photos:summary -- test-photos-hd
echo.
echo Full details of every photo: test-photos-hd\big-test-output.txt and test-photos-hd\api-results.csv
echo Send the summary above (and the output file if Claude asks) to Claude.
pause
