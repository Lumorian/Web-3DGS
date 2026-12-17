@echo off
chcp 65001 >nul
echo ============================================================
echo Web3D平台 - 服务状态检查
echo ============================================================
echo.

echo [1/4] 检查Python环境...
"..\.venv312\Scripts\python.exe" --version
if errorlevel 1 (
    echo ❌ 项目虚拟环境 .venv312 未找到，请先运行根目录「启动本地开发.bat」
    exit /b 1
)
echo ✅ Python环境正常（.venv312）
echo.

echo [2/4] 检查numpy-stl依赖...
"..\.venv312\Scripts\python.exe" -c "import stl; print('✅ numpy-stl已安装')" 2>nul
if errorlevel 1 (
    echo ❌ numpy-stl未安装
    echo 请运行: ..\.venv312\Scripts\pip.exe install numpy-stl==3.0.0
    exit /b 1
)
echo.

echo [3/4] 检查后端服务...
curl -s http://localhost:8000/health >nul 2>&1
if errorlevel 1 (
    echo ⚠️  后端服务未运行
    echo 请运行: backend\start.bat
) else (
    echo ✅ 后端服务运行中 (http://localhost:8000)
)
echo.

echo [4/4] 检查前端服务...
curl -s http://localhost:5173/ >nul 2>&1
if errorlevel 1 (
    echo ⚠️  前端服务未运行
    echo 请运行: cd src/web-frontend ^&^& npm run dev
) else (
    echo ✅ 前端服务运行中 (http://localhost:5173)
)
echo.

echo ============================================================
echo 访问地址
echo ============================================================
echo 前端界面: http://localhost:5173/admin/experimental/generation
echo 后端API:  http://localhost:8000
echo API文档:  http://localhost:8000/docs
echo.
echo ImageToSTL入口:
echo   1. 打开浏览器访问前端界面
echo   2. 找到第一个卡片 "🎨 ImageToSTL"
echo   3. 点击图片选中
echo   4. 上传图片即可使用
echo.
echo ============================================================
pause
