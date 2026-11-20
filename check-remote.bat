@echo off
cd /d "%~dp0"
if "%~2"=="" (
  echo Usage: check-remote.bat https://your-link.vercel.app YOUR_AI_SERVICE_KEY
  exit /b 1
)
set BASE_URL=%~1
set AI_SERVICE_KEY=%~2
powershell -NoProfile -ExecutionPolicy Bypass -File check-contract.ps1
