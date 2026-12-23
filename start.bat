@echo off
setlocal
title Llama.cpp Web Console - Port 5175
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 goto NO_NODE

if not exist "src\" goto START_SERVER
echo Building dashboard frontend...
call npm.cmd run build
if errorlevel 1 (
  echo [ERROR] Frontend build failed. Check the output above and run npm install if needed.
  pause
  exit /b 1
)

:START_SERVER

set "LLAMA_RESTART_INSTANCE=1"
set "LLAMA_OPEN_BROWSER=1"
set "PORT=5175"

echo Starting Llama.cpp Web Console on port 5175...
echo Any previous instance of this dashboard will shut down first.
echo Keep this window open while the dashboard is running.
echo.

node server\index.js
set "DASHBOARD_EXIT=%errorlevel%"
if "%DASHBOARD_EXIT%"=="0" exit /b 0

echo.
echo [ERROR] Dashboard stopped with exit code %DASHBOARD_EXIT%.
pause
exit /b %DASHBOARD_EXIT%

:NO_NODE
echo [ERROR] Node.js is not found in PATH!
echo Please install Node.js from https://nodejs.org/
pause
exit /b 1
