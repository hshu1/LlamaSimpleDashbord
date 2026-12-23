@echo off
chcp 65001 >nul
title LlamaSimpleDashbord - 环境一键初始化 (llama.cpp CUDA + models)
cd /d "%~dp0.."

where node >nul 2>nul
if errorlevel 1 (
    echo [ERROR] 未检测到 Node.js，请先从 https://nodejs.org/ 安装 Node.js (>= 22.5)
    pause
    exit /b 1
)

node scripts\setup_env.mjs %*
set "EXIT_CODE=%errorlevel%"

echo.
pause
exit /b %EXIT_CODE%
