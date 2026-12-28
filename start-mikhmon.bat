@echo off
setlocal
title MIKHMON Node.js
cd /d "%~dp0"

where node >nul 2>&1
if errorlevel 1 (
  echo [ERROR] Node.js tidak ditemukan. Silakan install Node.js terlebih dahulu.
  pause
  exit /b 1
)

if not exist "node_modules" (
  echo Menginstall dependensi...
  call npm install --omit=dev
  if errorlevel 1 (
    echo [ERROR] Gagal menjalankan npm install.
    pause
    exit /b 1
  )
)

echo Menjalankan MIKHMON Node.js di http://127.0.0.1:3000 ...
echo Tutup jendela ini atau tekan Ctrl+C untuk menghentikan server.
echo.

start "" cmd /c "timeout /t 2 /nobreak >nul && start http://127.0.0.1:3000"
node src/server.js

echo.
pause
