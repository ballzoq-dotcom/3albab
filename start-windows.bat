@echo off
chcp 65001 >nul
title 3albab - عالباب
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js غير مثبت. حمّله من https://nodejs.org (النسخة LTS 22 أو أحدث) ثم شغّل هذا الملف مرة أخرى.
  pause
  exit /b
)
if not exist node_modules (
  echo تثبيت المكتبات لأول مرة...
  call npm install --no-audit --no-fund
)
start "" http://localhost:3000/
node server.js
pause
