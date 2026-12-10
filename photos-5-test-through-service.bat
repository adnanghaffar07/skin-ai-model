@echo off
cd /d "%~dp0"
echo.
echo Tests ALL the sharp photos in test-photos-hd through the WHOLE service: photo scan, concerns, safety flag and product picks.
echo Every photo gets a DIFFERENT customer (oily, dry, sensitive, under 18, avoids fragrance, small budget, ...).
echo Each photo is one scan call plus store searches (about 10 to 25 seconds each). Do not close this window.
echo.
call npm run photos:api -- test-photos-hd --limit 1000
echo.
echo Done. Results are saved in test-photos-hd\api-results.csv. Send the printed results to Claude.
pause
