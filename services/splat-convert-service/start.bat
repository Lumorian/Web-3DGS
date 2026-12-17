@echo off
title web3d-splat-service
echo ========================================
echo  web3d-splat-service
echo  Node.js Format Conversion Service
echo ========================================
echo.
cd /d "%~dp0"
echo Starting on http://localhost:3001
echo.
node src/index.js
pause
