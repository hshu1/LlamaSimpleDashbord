@echo off
title Llama.cpp Web Console - Port 5175
cd /d "%~dp0"

echo ====================================================
echo   Llama.cpp Web Console Launcher
echo ====================================================
echo.

where node >nul 2>nul
if errorlevel 1 goto NO_NODE

where npm >nul 2>nul
if errorlevel 1 goto NO_NPM

echo Browser will open when the dashboard is ready.
set "LLAMA_RESTART_INSTANCE=1"
set "LLAMA_OPEN_BROWSER=1"
set "PORT=5175"

echo Starting Web Console via npm start on port 5175...
echo.
echo ====================================================
echo   Server is starting up...
echo   (Keep this window open)
echo ====================================================
echo.

call npm start
set "DASHBOARD_EXIT=%errorlevel%"

echo.
echo ====================================================
echo   Server process stopped.
echo ====================================================
echo.
pause
exit /b %DASHBOARD_EXIT%

:NO_NODE
echo [ERROR] Node.js is not found in PATH!
echo Please install Node.js from https://nodejs.org/
echo.
pause
exit /b 1

:NO_NPM
echo [ERROR] npm is not found in PATH!
echo.
pause
exit /b 1
