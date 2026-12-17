@echo off
REM ============================================================
REM Web3D 平台本地开发启动脚本（任意电脑 / 任意路径可用）
REM 功能：启动 API 后端 + Node 转换服务 + 前端展示（非 Docker）
REM
REM 可移植性优化（2026-09-21）：
REM   1. Python 3.12 自动探测（py launcher / 用户目录 / Program Files /
REM      常见盘符 / PATH），探测到即校验版本，避免误用 3.14 等其它版本。
REM   2. .venv312 不再只看“是否存在”，而是实际运行探针；
REM      跨电脑 / 跨路径失效时自动删除重建并安装依赖。
REM   3. Node.js 自动探测（PATH / Program Files / 用户目录 / nvm）。
REM   4. 前端依赖只做非破坏性校验，绝不自动执行根目录 npm install，
REM      因为本仓库前端源码位于 node_modules\web-frontend，
REM      直接 npm install 会把它当多余包删除导致源码丢失。
REM   5. 所有路径均加引号；传给 PowerShell 的路径走环境变量，
REM      支持含空格 / 中文 / 特殊字符的路径。
REM
REM 用法：
REM   双击本文件                 启动全部服务
REM   启动本地开发.bat --check   仅检测环境并打印结果，不启动服务
REM ============================================================

setlocal DisableDelayedExpansion
set "ROOT=%~dp0"
set "CHECKONLY="
if /i "%~1"=="--check" set "CHECKONLY=1"
if /i "%~1"=="check"   set "CHECKONLY=1"
setlocal EnableDelayedExpansion

chcp 936 >nul 2>&1

echo.
echo ============================================================
echo   Web3D 本地开发环境检测与启动
echo ============================================================
echo   项目路径: %ROOT%
echo.

REM --- 探测 curl（用于健康检查，缺失时回退 PowerShell）---
set "HAS_CURL="
where curl >nul 2>&1
if !errorlevel! equ 0 set "HAS_CURL=1"

REM ============================================================
REM [1/5] Python 3.12
REM ============================================================
echo [1/5] 检测 Python 3.12 环境 ...
set "PYTHON_CMD="
call :FIND_PYTHON
if not defined PYTHON_CMD (
    echo [X] 未找到可用的 Python 3.12。
    echo     请安装 Python 3.12.x，安装时务必勾选 Add python.exe to PATH：
    echo       https://www.python.org/downloads/
    echo     安装完成后重新双击本脚本即可。
    if not defined CHECKONLY pause
    exit /b 1
)
echo [OK] Python: !PYTHON_CMD!
!PYTHON_CMD! --version

set "VENV_DIR=%ROOT%.venv312"
set "VENV_PY=%VENV_DIR%\Scripts\python.exe"
set "VENV_OK="
call :CHECK_VENV
if defined VENV_OK (
    set "VENV_STATUS=可用"
    echo [OK] Python 虚拟环境可用: .venv312
) else (
    set "VENV_STATUS=需重建"
    if defined CHECKONLY (
        echo [WARN] .venv312 缺失或已失效，正式启动时会自动重建
    ) else (
        echo [WARN] .venv312 缺失或已失效（可能来自其它电脑），正在重建...
        if exist "!VENV_DIR!" rmdir /s /q "!VENV_DIR!" >nul 2>&1
        !PYTHON_CMD! -m venv "!VENV_DIR!"
        if !errorlevel! neq 0 (
            echo [X] 虚拟环境创建失败
            pause
            exit /b 1
        )
        echo ... 安装 Python 依赖，首次可能需要几分钟 ...
        "!VENV_PY!" -m pip install --upgrade pip
        "!VENV_PY!" -m pip install -r "%ROOT%backend\requirements.txt"
        if !errorlevel! neq 0 (
            echo [X] Python 依赖安装失败
            pause
            exit /b 1
        )
        echo [OK] Python 虚拟环境重建完成
    )
)

REM ============================================================
REM [2/5] Node.js
REM ============================================================
echo.
echo [2/5] 检测 Node.js 环境 ...
set "NODE_EXE="
set "NPM_CMD="
call :FIND_NODE
if not defined NODE_EXE (
    echo [X] 未找到 Node.js，前端与模型转换服务需要它。
    echo     请安装 Node.js LTS，建议 18 及以上：
    echo       https://nodejs.org/zh-cn/download
    echo     安装完成后重新双击本脚本即可。
    if not defined CHECKONLY pause
    exit /b 1
)
echo [OK] Node.js: !NODE_EXE!
"!NODE_EXE!" --version
echo [OK] npm: !NPM_CMD!

set "NODE_VER="
"!NODE_EXE!" --version > "%TEMP%\web3d_node_ver.txt" 2>nul
set /p NODE_VER=<"%TEMP%\web3d_node_ver.txt"
del "%TEMP%\web3d_node_ver.txt" >nul 2>&1

REM --- 前端依赖非破坏性校验 ---
set "VITE_JS=%ROOT%node_modules\vite\bin\vite.js"
if exist "!VITE_JS!" (
    set "ROOT_NM_STATUS=就绪"
    echo [OK] 前端依赖已存在 node_modules
    REM 原生模块自检，判断是否来自不同架构的电脑
    cd /d "%ROOT%"
    "!NODE_EXE!" -e "try{require('esbuild');require('sharp');process.exit(0)}catch(e){process.exit(1)}" >nul 2>&1
    if !errorlevel! neq 0 (
        set "ROOT_NM_STATUS=平台不兼容"
        echo [WARN] esbuild 或 sharp 原生模块无法在当前平台加载
        echo        可能来自不同架构的电脑，前端可能启动失败
    )
) else (
    set "ROOT_NM_STATUS=缺失"
    echo [WARN] 未找到前端依赖 node_modules\vite\bin\vite.js
)

REM --- 转换服务依赖状态（仅判断，不安装）---
set "SPLAT_DIR=%ROOT%services\splat-convert-service"
set "SPLAT_INDEX=%SPLAT_DIR%\src\index.js"
set "SPLAT_NM=%SPLAT_DIR%\node_modules"
if not exist "!SPLAT_INDEX!" (
    set "SPLAT_STATUS=未包含(跳过)"
) else (
    if exist "!SPLAT_NM!" (
        set "SPLAT_STATUS=就绪"
    ) else (
        set "SPLAT_STATUS=需安装"
    )
)

REM --- --check 模式：只报告，不启动、不修改 ---
if defined CHECKONLY (
    echo.
    echo ============================================================
    echo   环境检测结果 - CHECK 模式，未启动服务，未修改文件
    echo ============================================================
    echo   Python     : !PYTHON_CMD!
    echo   venv       : !VENV_STATUS!  .venv312
    echo   Node.js    : !NODE_EXE!
    echo   版本       : !NODE_VER!
    echo   npm        : !NPM_CMD!
    echo   平台       : %PROCESSOR_ARCHITECTURE%
    echo   前端依赖   : !ROOT_NM_STATUS!
    echo   转换服务   : !SPLAT_STATUS!
    echo ============================================================
    exit /b 0
)

REM --- 前端依赖缺失时的安全指引，绝不自动 npm install ---
if not exist "!VITE_JS!" (
    echo.
    echo [X] 前端依赖缺失，本脚本不会自动执行 npm install。
    echo     原因：本仓库把前端源码放在 node_modules\web-frontend 下，
    echo     根目录 npm install 会把它当作多余包删除，导致源码丢失。
    echo     解决办法（任选其一）：
    echo       1. 从一台能正常运行的同架构 Windows 电脑，
    echo          把整个 node_modules 目录复制到本项目根目录。
    echo       2. 先修复 package.json 的 workspaces 路径，再手动 npm install。
    echo.
    pause
    exit /b 1
)

REM ============================================================
REM [3/5] 清理端口
REM ============================================================
echo.
echo [3/5] 清理端口占用 8000 / 3001 / 5173 / 8090 ...
set "PORTS=8000 3001 5173 8090"
if not exist "%ROOT%tests\clean-port.ps1" (
    echo [WARN] tests\clean-port.ps1 缺失，使用简单端口清理
    for %%p in (!PORTS!) do (
        for /f "tokens=5" %%a in ('netstat -ano ^| findstr /c:":%%p "') do taskkill /f /pid %%a >nul 2>&1
    )
) else (
    for %%p in (!PORTS!) do (
        powershell -NoProfile -ExecutionPolicy Bypass -File "%ROOT%tests\clean-port.ps1" -Port %%p
        ping -n 2 127.0.0.1 >nul
    )
)
echo [OK] 端口清理完成

REM ============================================================
REM [4/5] 后端 + 转换服务 + 手机端预览
REM ============================================================
echo.
echo [4/5] 启动后端服务 ...
set "LOGS_DIR=%ROOT%backend\logs"
set "BACKEND_DIR=%ROOT%backend"
set "PYTHON_EXE=%VENV_PY%"
set "UVICORN_OUT=%LOGS_DIR%\uvicorn.log"
set "UVICORN_ERR=%LOGS_DIR%\uvicorn-err.log"
set "NODE_OUT=%LOGS_DIR%\node-service.log"
set "NODE_ERR=%LOGS_DIR%\node-service-err.log"
set "MOBILE_OUT=%LOGS_DIR%\mobile-serve.log"
set "MOBILE_ERR=%LOGS_DIR%\mobile-serve-err.log"
set "MOBILE_DIR=%ROOT%mobile-apps\capacitor-app"
if not exist "!LOGS_DIR!" mkdir "!LOGS_DIR!"

powershell -NoProfile -Command "Start-Process -FilePath $env:PYTHON_EXE -ArgumentList '-m','uvicorn','app.main:app','--host','0.0.0.0','--port','8000' -WorkingDirectory $env:BACKEND_DIR -RedirectStandardOutput $env:UVICORN_OUT -RedirectStandardError $env:UVICORN_ERR -WindowStyle Hidden"
echo [INFO] 后端日志: backend\logs\uvicorn.log

set "BACKEND_WAIT=0"
echo [wait] 等待后端就绪，最长 15 秒 ...
:BACKEND_WAIT_LOOP
ping -n 2 127.0.0.1 >nul
set /a BACKEND_WAIT+=1
call :CHECK_HEALTH "http://localhost:8000/health"
if not defined HEALTH_OK (
    if !BACKEND_WAIT! lss 15 goto :BACKEND_WAIT_LOOP
    echo [WARN] 后端 15 秒内未就绪，日志: backend\logs\uvicorn.log
    type "!UVICORN_OUT!" 2>nul
    echo.
    echo [INFO] 按任意键继续，其余服务仍会尝试启动 ...
    pause >nul
)
echo [OK] 后端已启动 http://localhost:8000

echo.
echo 启动 Node.js 模型转换服务 services/splat-convert-service ...
if not exist "!SPLAT_INDEX!" (
    echo [WARN] 转换服务目录不存在，跳过，不影响其它服务
    goto :SPLAT_SKIP
)
if not exist "!SPLAT_NM!" (
    echo [WARN] Node.js 依赖未安装，正在安装 ...
    cd /d "!SPLAT_DIR!"
    call "!NPM_CMD!" install --no-audit --no-fund
    if !errorlevel! neq 0 (
        echo [X] Node.js 依赖安装失败，跳过转换服务
        echo     模型格式转换功能不可用，其它服务不受影响
        goto :SPLAT_SKIP
    )
    echo [OK] Node.js 依赖安装完成
)
powershell -NoProfile -Command "Start-Process -FilePath $env:NODE_EXE -ArgumentList 'src/index.js' -WorkingDirectory $env:SPLAT_DIR -RedirectStandardOutput $env:NODE_OUT -RedirectStandardError $env:NODE_ERR -WindowStyle Hidden"
echo [INFO] Node.js 服务日志: backend\logs\node-service.log

set "NODE_WAIT=0"
:NODE_WAIT_LOOP
ping -n 2 127.0.0.1 >nul
set /a NODE_WAIT+=1
call :CHECK_HEALTH "http://localhost:3001/api/health"
if not defined HEALTH_OK (
    if !NODE_WAIT! lss 10 goto :NODE_WAIT_LOOP
    echo [WARN] Node.js 服务启动超时，日志: backend\logs\node-service.log
) else (
    echo [OK] Node.js 转换服务已启动 http://localhost:3001
)
:SPLAT_SKIP

if exist "!MOBILE_DIR!\scripts\serve.mjs" (
    echo 启动手机端静态预览服务 mobile-apps/capacitor-app，端口 8090 ...
    powershell -NoProfile -Command "Start-Process -FilePath $env:NODE_EXE -ArgumentList 'scripts/serve.mjs','8090' -WorkingDirectory $env:MOBILE_DIR -RedirectStandardOutput $env:MOBILE_OUT -RedirectStandardError $env:MOBILE_ERR -WindowStyle Hidden"
    echo [INFO] 手机端日志: backend\logs\mobile-serve.log
    echo [OK] 手机端静态预览已启动 http://localhost:8090
) else (
    echo [INFO] 未找到 mobile-apps\capacitor-app，跳过 8090 预览服务
)

REM ============================================================
REM [5/5] 前端
REM ============================================================
echo.
echo [5/5] 启动前端服务 ...
set "FRONTEND_DIR="
set "FRONTEND_ROOTARG="
if exist "%ROOT%src\web-frontend\package.json" (
    set "FRONTEND_DIR=%ROOT%src\web-frontend"
) else (
    if exist "%ROOT%node_modules\web-frontend\package.json" (
        set "FRONTEND_DIR=%ROOT%"
        set "FRONTEND_ROOTARG="%ROOT%node_modules\web-frontend""
    ) else (
        echo [X] 未找到前端源码，src\web-frontend 与 node_modules\web-frontend 均不存在
        pause
        exit /b 1
    )
)
echo [INFO] 前端源码目录: !FRONTEND_DIR!

echo.
echo ============================================================
echo   Frontend: http://localhost:5173
echo   Admin:    http://localhost:5173/admin/login   admin / use_ADMIN_BOOTSTRAP_PASSWORD
echo   Backend:  http://localhost:8000
echo   SplatSrv: http://localhost:3001
echo   Mobile:   http://localhost:8090   手机端静态预览，或本机IP:8090
echo ============================================================
echo   按 Ctrl+C 停止；随后会自动清理后台服务。
echo.

cd /d "!FRONTEND_DIR!"
"!NODE_EXE!" "!VITE_JS!" !FRONTEND_ROOTARG!

echo.
echo 前端已停止，正在清理后台服务 ...
call :KILL_PORT 8000
call :KILL_PORT 3001
call :KILL_PORT 8090
call :KILL_PORT 5173
echo [OK] 所有后台服务已停止
echo.

pause
goto :eof


REM ============================================================
REM 子程序：Python 3.12 探测
REM ============================================================
:FIND_PYTHON
REM 1) py launcher 指定 3.12，注册表驱动，最可靠
py -3.12 -c "import sys" >nul 2>&1
if !errorlevel! equ 0 (
    set "PYTHON_CMD=py -3.12"
    goto :eof
)

REM 2) 当前用户安装目录，自动适配任意用户名
if not defined PYTHON_CMD if exist "%LOCALAPPDATA%\Programs\Python\Python312\python.exe" call :SET_PYTHON_IF_OK "%LOCALAPPDATA%\Programs\Python\Python312\python.exe"

REM 3) 系统级安装目录
if not defined PYTHON_CMD if exist "%ProgramFiles%\Python312\python.exe" call :SET_PYTHON_IF_OK "%ProgramFiles%\Python312\python.exe"
if not defined PYTHON_CMD if defined ProgramFiles(x86) if exist "%ProgramFiles(x86)%\Python312\python.exe" call :SET_PYTHON_IF_OK "%ProgramFiles(x86)%\Python312\python.exe"
if not defined PYTHON_CMD if exist "%ProgramFiles%\Python312-32\python.exe" call :SET_PYTHON_IF_OK "%ProgramFiles%\Python312-32\python.exe"

REM 4) 常见盘符下的安装目录
for %%R in (C D E F G) do (
    if not defined PYTHON_CMD if exist "%%R:\Python312\python.exe" call :SET_PYTHON_IF_OK "%%R:\Python312\python.exe"
    if not defined PYTHON_CMD if exist "%%R:\Python\Python312\python.exe" call :SET_PYTHON_IF_OK "%%R:\Python\Python312\python.exe"
    if not defined PYTHON_CMD if exist "%%R:\Program Files\Python312\python.exe" call :SET_PYTHON_IF_OK "%%R:\Program Files\Python312\python.exe"
    if not defined PYTHON_CMD if exist "%%R:\Program Files (x86)\Python312\python.exe" call :SET_PYTHON_IF_OK "%%R:\Program Files (x86)\Python312\python.exe"
)

REM 5) 旧机器写死路径，兜底兼容
if not defined PYTHON_CMD if exist "C:\Users\111\AppData\Local\Programs\Python\Python312\python.exe" call :SET_PYTHON_IF_OK "C:\Users\111\AppData\Local\Programs\Python\Python312\python.exe"
if not defined PYTHON_CMD if exist "C:\Users\boston\AppData\Local\Programs\Python\Python312\python.exe" call :SET_PYTHON_IF_OK "C:\Users\boston\AppData\Local\Programs\Python\Python312\python.exe"

REM 6) PATH 中的 python / python3.12，逐个校验版本
if not defined PYTHON_CMD (
    for /f "delims=" %%P in ('where python 2^>nul') do (
        if not defined PYTHON_CMD call :SET_PYTHON_IF_OK "%%~fP"
    )
)
if not defined PYTHON_CMD (
    for /f "delims=" %%P in ('where python3.12 2^>nul') do (
        if not defined PYTHON_CMD call :SET_PYTHON_IF_OK "%%~fP"
    )
)
goto :eof

:SET_PYTHON_IF_OK
set "PYTEST=%~f1"
"%PYTEST%" -c "import sys; sys.exit(0 if sys.version_info[:2]==(3,12) else 1)" >nul 2>&1
if !errorlevel! equ 0 set PYTHON_CMD="%PYTEST%"
goto :eof


REM ============================================================
REM 子程序：虚拟环境探针
REM ============================================================
:CHECK_VENV
set "VENV_OK="
if not exist "!VENV_PY!" goto :eof
"!VENV_PY!" -c "import sys; sys.exit(0 if sys.version_info[:2]==(3,12) else 1)" >nul 2>&1
if !errorlevel! neq 0 goto :eof
"!VENV_PY!" -c "import fastapi, uvicorn" >nul 2>&1
if !errorlevel! neq 0 goto :eof
set "VENV_OK=1"
goto :eof


REM ============================================================
REM 子程序：Node.js 探测
REM ============================================================
:FIND_NODE
if not defined NODE_EXE (
    for /f "delims=" %%P in ('where node 2^>nul') do (
        if not defined NODE_EXE call :SET_NODE_IF_OK "%%~fP"
    )
)
if not defined NODE_EXE if exist "%ProgramFiles%\nodejs\node.exe" call :SET_NODE_IF_OK "%ProgramFiles%\nodejs\node.exe"
if not defined NODE_EXE if defined ProgramFiles(x86) if exist "%ProgramFiles(x86)%\nodejs\node.exe" call :SET_NODE_IF_OK "%ProgramFiles(x86)%\nodejs\node.exe"
if not defined NODE_EXE if exist "%LOCALAPPDATA%\Programs\nodejs\node.exe" call :SET_NODE_IF_OK "%LOCALAPPDATA%\Programs\nodejs\node.exe"
if not defined NODE_EXE if defined NVM_HOME if exist "%NVM_HOME%\node.exe" call :SET_NODE_IF_OK "%NVM_HOME%\node.exe"
if not defined NODE_EXE if defined NVM_SYMLINK if exist "%NVM_SYMLINK%\node.exe" call :SET_NODE_IF_OK "%NVM_SYMLINK%\node.exe"
if not defined NODE_EXE if exist "%APPDATA%\nvm\node.exe" call :SET_NODE_IF_OK "%APPDATA%\nvm\node.exe"
goto :eof

:SET_NODE_IF_OK
set "NODE_CAND=%~f1"
"%NODE_CAND%" --version >nul 2>&1
if !errorlevel! neq 0 goto :eof
set "NODE_EXE=%NODE_CAND%"
for %%F in ("%NODE_CAND%") do set "NODE_BIN_DIR=%%~dpF"
if exist "!NODE_BIN_DIR!npm.cmd" (
    set "NPM_CMD=!NODE_BIN_DIR!npm.cmd"
) else (
    set "NPM_CMD=npm"
)
goto :eof


REM ============================================================
REM 子程序：健康检查
REM ============================================================
:CHECK_HEALTH
set "HEALTH_OK="
if defined HAS_CURL (
    curl -s -o nul --max-time 2 "%~1" >nul 2>&1
    if !errorlevel! equ 0 set "HEALTH_OK=1"
) else (
    powershell -NoProfile -Command "try { $r = Invoke-WebRequest -UseBasicParsing -TimeoutSec 2 -Uri '%~1'; if ($r.StatusCode -ge 200 -and $r.StatusCode -lt 500) { exit 0 } else { exit 1 } } catch { exit 1 }" >nul 2>&1
    if !errorlevel! equ 0 set "HEALTH_OK=1"
)
goto :eof


REM ============================================================
REM 子程序：按端口杀进程
REM ============================================================
:KILL_PORT
for /f "tokens=5" %%a in ('netstat -ano ^| findstr /c:":%1 "') do taskkill /f /pid %%a >nul 2>&1
goto :eof
