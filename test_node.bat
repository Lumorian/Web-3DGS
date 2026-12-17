@echo off
setlocal enabledelayedexpansion
set "ROOT=D:\BaiduNetdiskDownload\Web3D\"
echo.
echo [4/5] 启动 Node.js 格式转换服务 (services/splat-convert-service)...
if not exist "%ROOT%services\splat-convert-service\src\index.js" (
    echo [WARN] 转换服务目录不存在，跳过(不影响其他服务)
    goto :NODE_SKIP
)
if not exist "%ROOT%services\splat-convert-service\node_modules" (
    echo [WARN] Node.js 依赖未安装，正在安装...
)
:NODE_SKIP
echo done
