@echo off
setlocal
cd /d "%~dp0"
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0setup-PinFetch.ps1"
set EXITCODE=%ERRORLEVEL%
echo.
if "%EXITCODE%"=="0" (
  echo Setup finished successfully.
) else (
  echo Setup failed with exit code %EXITCODE%.
)
echo.
pause
exit /b %EXITCODE%
