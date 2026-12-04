@echo off
cd /d "%~dp0"
echo.
echo Compares the model with the labels you typed in test-photos\results.csv (the *_truth columns).
echo.
call npm run photos:score
echo.
pause
