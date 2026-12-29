@echo off
setlocal
title Llama.cpp Dashboard
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 goto NO_NODE

set "LLAMA_RESTART_INSTANCE=1"
set "LLAMA_OPEN_BROWSER=1"
set "PORT=5175"
set "NODE_ENV=production"
:RUN_LOOP
if exist "src\" (
  node packaging\start.mjs
) else (
  node server\index.js
)
set "DASHBOARD_EXIT=%errorlevel%"
if "%DASHBOARD_EXIT%"=="75" (
  set "LLAMA_OPEN_BROWSER=0"
  echo.
  goto RUN_LOOP
)
if "%DASHBOARD_EXIT%"=="0" exit /b 0
echo.
echo [ERROR] winLlamaCppDeck stopped with exit code %DASHBOARD_EXIT%.
pause
exit /b %DASHBOARD_EXIT%

:NO_NODE
echo [ERROR] Node.js is missing. Install Node.js 24 and run npm ci.
pause
exit /b 1
