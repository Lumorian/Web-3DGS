@echo off
REM ============================================================================
REM  Web3D mobile - one-click Android APK build + install (Debug)
REM  Fix: JDK 25 rejected by Gradle/AGP (Unsupported class file major version 69)
REM       Capacitor 8 Android lib requires Java 21 (sourceCompatibility 21)
REM  Usage: double-click this file, or run scripts\build-apk.bat inside mobile-apps\capacitor-app
REM  NOTE: all text is ASCII to avoid GBK/UTF-8 cmd parsing crash ("flash window")
REM ============================================================================
setlocal enabledelayedexpansion

REM ---- 1) Auto-detect JDK 21 (preferred), fallback JDK 17 ---------------------
set "JDK21="
if exist "C:\Program Files\Eclipse Adoptium" (
  for /d %%d in ("C:\Program Files\Eclipse Adoptium\jdk-21*") do set "JDK21=%%d"
)
if not defined JDK21 (
  for /d %%d in ("C:\Program Files\Java\jdk-21*") do set "JDK21=%%d"
)
if not defined JDK21 (
  echo [ERROR] JDK 21 not found. Install it first:
  echo   winget install --id EclipseAdoptium.Temurin.21.JDK -e --accept-source-agreements --accept-package-agreements --silent
  pause
  exit /b 1
)
echo [OK] Using JDK: %JDK21%
set "JAVA_HOME=%JDK21%"

REM ---- 2) Android SDK path ----------------------------------------------------
set "SDK=C:\Android\Sdk"
if not exist "%SDK%\cmdline-tools" (
  echo [ERROR] Android SDK not found at %SDK%. Install components:
  echo   %SDK%\cmdline-tools\latest\cmdline-tools\bin\sdkmanager.bat "platform-tools" "build-tools;35.0.0" "platforms;android-36"
  pause
  exit /b 1
)

REM ---- 3) Enter android dir and write local.properties ------------------------
REM Fix: script now lives in scripts/, so android is one level up (..\\android)
cd /d "%~dp0..\android"
REM Write sdk.dir with forward slashes, no trailing space (Gradle rejects trailing char)
set "SDKDIR=%SDK:\=/%"
>local.properties echo sdk.dir=%SDKDIR%
echo [OK] local.properties written (sdk.dir=%SDKDIR%)

REM ---- 4) Sync www -> assets/public (avoid npx cap sync trash bug) ------------
echo [..] Syncing www assets to assets/public
xcopy /E /I /Y "..\www\*" "app\src\main\assets\public\" >nul
echo [OK] Assets synced

REM ---- 5) Build Debug APK ------------------------------------------------------
echo [..] Building Debug APK (JDK 21)...
call gradlew.bat assembleDebug
if errorlevel 1 (
  echo [FAIL] Build error, check Gradle logs above.
  pause
  exit /b 1
)

set "APK=app\build\outputs\apk\debug\app-debug.apk"
if not exist "%APK%" (
  echo [FAIL] APK not generated: %CD%\%APK%
  pause
  exit /b 1
)
echo [OK] APK generated: %CD%\%APK%

REM ---- 6) Install to connected emulator / device ------------------------------
set "ADB=%SDK%\platform-tools\adb.exe"
if exist "%ADB%" (
  "%ADB%" devices
  echo [..] Installing APK to first connected device (to pick a device: adb -s ^<serial^> install -r "%APK%")
  "%ADB%" install -r "%APK%"
  if errorlevel 1 (
    echo [WARN] Install failed: check emulator running and adb devices shows it.
  ) else (
    echo [DONE] Installed. Open "3D Model Library" on emulator/device.
  )
) else (
  echo [WARN] adb not found. Install manually: %APK%
)

pause
endlocal
