@echo off
setlocal
cd /d "%~dp0.."
call npm.cmd run build
if errorlevel 1 (
  pause
  exit /b 1
)
