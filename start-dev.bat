@echo off
cd /d "%~dp0"
title SkillUp 2.0 - Development Server
if not exist "server\.env" (
  copy "server\.env.example" "server\.env" >nul
  echo Created server\.env. Please edit JWT_SECRET before real use.
)
call npm run dev
pause
