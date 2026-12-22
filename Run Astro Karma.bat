@echo off
title Astro Karma

REM Astro Karma now runs on Firebase (Firestore + Google sign-in), so only the
REM web app needs to run locally. The old FastAPI backend in api\ is not used.

cd /d "%~dp0web"
if not exist .env copy .env.example .env >nul
if not exist node_modules echo Installing frontend dependencies (first run only)...
if not exist node_modules call npm install

echo.
echo Starting Astro Karma - your browser will open at http://localhost:5173
echo Close this window to stop.
echo.

call npm run dev -- --open

echo.
echo Astro Karma web has stopped.
pause
