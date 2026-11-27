@echo off
cd /d "%~dp0"
title SkillUp - Install

echo ============================================
echo   SkillUp 2.0 - Install dependencies
echo ============================================
echo.
node --version
if errorlevel 1 (
  echo [ERROR] Please install Node.js 20 or newer first.
  pause
  exit /b 1
)
call npm run install:all
if errorlevel 1 (
  echo.
  echo [ERROR] Package installation failed. Check the error above and your internet connection.
  pause
  exit /b 1
)
if not exist "server\.env" (
  copy "server\.env.example" "server\.env" >nul
  echo Created server\.env. Change JWT_SECRET and admin password before real use.
)
echo.
echo [DONE] Installation complete. Run start-dev.bat to start the system.
pause
