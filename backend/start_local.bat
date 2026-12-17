@echo off
REM 统一使用项目虚拟环境 .venv312（避免误用系统其他 Python 版本如 Python38）
if not exist "..\.venv312\Scripts\python.exe" (
    echo [错误] 未找到 .venv312，请先运行根目录「启动本地开发.bat」
    pause
    exit /b 1
)
echo [✓] 使用项目虚拟环境 .venv312
"..\.venv312\Scripts\pip.exe" install -r requirements.txt -q
"..\.venv312\Scripts\python.exe" -m uvicorn app.main:app --host 0.0.0.0 --port 8000
