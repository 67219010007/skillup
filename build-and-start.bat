@echo off
cd /d "%~dp0"
title SkillUp 2.0 - Production Build
call npm run build
if errorlevel 1 (
  echo [ERROR] React build failed. Check the error above.
  pause
  exit /b 1
)
call npm start
pause
