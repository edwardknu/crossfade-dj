@echo off
title Crossfade - keep this window open while you play
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo Crossfade needs Node.js. Install it from https://nodejs.org and then open this file again.
  pause
  exit /b 1
)

set "NEED="
if not exist "node_modules\vite\bin\vite.js" set NEED=1
if not exist "node_modules\ws\package.json" set NEED=1
if defined NEED (
  echo Installing what Crossfade needs. This takes under a minute.
  call npm.cmd install --no-fund --no-audit
  if errorlevel 1 (
    echo.
    echo The install failed. Check your internet connection and open this file again.
    pause
    exit /b 1
  )
)

rem Already running in another window: just show it.
curl.exe -s http://localhost:4747/ 2>nul | "%SystemRoot%\System32\findstr.exe" /c:"Crossfade DJ" >nul
if not errorlevel 1 (
  if not defined CROSSFADE_TEST start "" http://localhost:4747/
  echo Crossfade is already running. Opened it in your browser.
  exit /b 0
)

echo Opening Crossfade in your browser. Keep this window open while you play; close it to stop.
call npm.cmd start
echo.
echo Crossfade has stopped. If that was unexpected, the reason is shown above.
pause
