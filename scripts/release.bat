@echo off
setlocal
cd /d "%~dp0.."
python -P packaging\release.py %*
if errorlevel 1 (
  echo Release failed. Check the errors above.
  pause
  exit /b 1
)
echo Release verified. See the release folder.
if "%~1"=="" pause
