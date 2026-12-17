@echo off
chcp 65001 >nul
REM =====================================================================
REM Web3D backend-only image packaging (STANDALONE, does NOT touch build-offline.bat)
REM ---------------------------------------------------------------------
REM Use this when you ONLY changed backend code (e.g. fixing a customer crash)
REM and want to repackage just the backend image+tar, leaving frontend /
REM nginx / convert / base image tars in release-offline\ completely untouched.
REM
REM What it does:
REM   1) ensure the required base image is loaded (training=web3d-opensplat:cpu,
REM      else python:3.12-slim) - skip if already present
REM   2) build web3d-backend:offline (same Dockerfile as full build)
REM   3) export ONLY web3d-backend.offline.tar (overwrites the one in release)
REM   4) re-copy delivery scripts (compose/database/nginx/deploy) so the latest
REM      config (e.g. seed mount) ships - cheap, no rebuild
REM
REM After this: re-zip release-offline\ and resend, OR on customer side:
REM   deploy.bat --stop  ->  overwrite the tar  ->  deploy.bat
REM =====================================================================
setlocal enabledelayedexpansion
set "PROJECT_ROOT=%~dp0"
set "BACKEND_DIR=%PROJECT_ROOT%backend"
set "RELEASE_DIR=%PROJECT_ROOT%release-offline"
set "REL_BACKEND=%RELEASE_DIR%\backend"
set "REL_IMAGES=%REL_BACKEND%\images"
set "BASE_IMAGES_SRC=E:\软件开发\Agent-project\docker-image\Web3D-images"

REM must match how the full package was built (Dockerfile.train includes opensplat)
set "BUILD_TRAINING=1"
REM optional: bake dev SQLite data as seed (customer auto-syncs on start)
set "SEED_DEV_DATA=1"

where docker >nul 2>&1 || (echo [ERROR] Docker required & pause & exit /b 1)

REM -- ensure needed base image present (idempotent) --
if "%BUILD_TRAINING%"=="1" (
  docker image inspect web3d-opensplat:cpu >nul 2>&1 || (
    if exist "%BASE_IMAGES_SRC%\opensplat_cpu.tar" (
      echo [INFO] load opensplat_cpu.tar ...
      docker load -i "%BASE_IMAGES_SRC%\opensplat_cpu.tar" || (echo [ERROR] failed to load training image & pause & exit /b 1)
      for /f "tokens=*" %%i in ('docker images --format "{{.Repository}}:{{.Tag}}" 2^>nul ^| findstr /I "opensplat"') do (
        if /I not "%%i"=="web3d-opensplat:cpu" ( docker tag "%%i" web3d-opensplat:cpu )
      )
    ) else (
      echo [ERROR] BUILD_TRAINING=1 but opensplat_cpu.tar missing in %BASE_IMAGES_SRC%
      pause & exit /b 1
    )
  )
) else (
  docker image inspect python:3.12-slim >nul 2>&1 || (
    if exist "%BASE_IMAGES_SRC%\python-3.12-slim.tar" (
      echo [INFO] load python-3.12-slim.tar ...
      docker load -i "%BASE_IMAGES_SRC%\python-3.12-slim.tar" || (echo [ERROR] failed to load python base & pause & exit /b 1)
    ) else (
      echo [ERROR] python base tar missing in %BASE_IMAGES_SRC%
      pause & exit /b 1
    )
  )
)

REM -- build backend image only --
echo [INFO] building backend image web3d-backend:offline (backend-only) ...
cd /d "%BACKEND_DIR%"
if "%BUILD_TRAINING%"=="1" (
  docker build -t web3d-backend:offline -f Dockerfile.train . || (echo [ERROR] backend build failed & pause & exit /b 1)
) else (
  docker build -t web3d-backend:offline -f Dockerfile . || (echo [ERROR] backend build failed & pause & exit /b 1)
)

REM -- export ONLY backend tar (overwrite existing in release) --
echo [INFO] exporting web3d-backend.offline.tar ...
if not exist "%REL_IMAGES%" mkdir "%REL_IMAGES%"
docker save web3d-backend:offline -o "%REL_IMAGES%\web3d-backend.offline.tar" || (echo [ERROR] backend tar export failed & pause & exit /b 1)

REM -- re-copy delivery scripts (cheap) so latest config ships --
echo [INFO] re-copying delivery scripts ...
if not exist "%REL_BACKEND%" mkdir "%REL_BACKEND%"
copy /Y "%BACKEND_DIR%\docker-compose.offline.yml" "%REL_BACKEND%\" >nul
if exist "%BACKEND_DIR%\database" xcopy /E /I /Y "%BACKEND_DIR%\database" "%REL_BACKEND%\database" >nul
if exist "%BACKEND_DIR%\nginx" xcopy /E /I /Y "%BACKEND_DIR%\nginx" "%REL_BACKEND%\nginx" >nul
if not exist "%REL_BACKEND%\nginx\ssl" mkdir "%REL_BACKEND%\nginx\ssl"
if not exist "%REL_BACKEND%\uploads" mkdir "%REL_BACKEND%\uploads"
if not exist "%REL_BACKEND%\models"  mkdir "%REL_BACKEND%\models"
if not exist "%REL_BACKEND%\logs"    mkdir "%REL_BACKEND%\logs"
if "%SEED_DEV_DATA%"=="1" (
  if exist "%BACKEND_DIR%\web3d.db" (
    if not exist "%REL_BACKEND%\seed" mkdir "%REL_BACKEND%\seed"
    copy /Y "%BACKEND_DIR%\web3d.db" "%REL_BACKEND%\seed\web3d.db" >nul
    echo [INFO] SEED_DEV_DATA=1: dev web3d.db baked as seed (customer auto-syncs on start)
  ) else (
    echo [WARN] SEED_DEV_DATA=1 but backend\web3d.db not found, skip seeding
  )
)
copy /Y "%PROJECT_ROOT%\deploy.bat" "%RELEASE_DIR%\" >nul
copy /Y "%PROJECT_ROOT%\deploy.sh" "%RELEASE_DIR%\" >nul

echo.
echo [INFO] backend-only package updated: %REL_IMAGES%\web3d-backend.offline.tar
echo [INFO] frontend / nginx / convert / base image tars are UNCHANGED.
echo [INFO] Re-zip release-offline\ and resend, OR on customer side:
echo [INFO]   deploy.bat --stop  ->  overwrite the tar  ->  deploy.bat
REM wait a few seconds so the user can read output when double-clicking;
REM in automation (no console) it just counts down and exits.
timeout /t 8 /nobreak >nul 2>&1 || pause
