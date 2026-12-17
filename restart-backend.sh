#!/usr/bin/env bash
# Web3D 后端快速重启脚本（Git Bash / WSL 可用）
# 自动停止占用 8000 端口的进程，并用 .venv312 重新启动后端

set -e

ROOT=$(cd "$(dirname "$0")" && pwd)
PYTHON="$ROOT/.venv312/Scripts/python.exe"

echo ""
echo "========================================"
echo "  Web3D 后端快速重启"
echo "========================================"
echo ""

# 停止占用 8000 端口的进程
echo "[1/3] 正在停止占用 8000 端口的进程..."
for pid in $(netstat -ano 2>/dev/null | grep -E ":8000 " | awk '{print $5}' | sort -u); do
    if [[ "$pid" =~ ^[0-9]+$ ]]; then
        echo "  - 停止 PID $pid"
        taskkill //F //PID "$pid" >/dev/null 2>&1 || true
    fi
done

# 兜底：杀掉所有命令行包含 uvicorn 的 python.exe
echo "[2/3] 正在扫描残留 uvicorn 进程..."
for pid in $(wmic process where "commandline like '%uvicorn%'" get processid /format:csv 2>/dev/null | tail -n +2 | grep -oP '\d+' | sort -u); do
    echo "  - 停止 PID $pid"
    taskkill //F //PID "$pid" >/dev/null 2>&1 || true
done

sleep 2

# 启动后端
echo "[3/3] 正在用 .venv312 启动后端..."
if [ ! -f "$PYTHON" ]; then
    echo "[错误] 未找到 .venv312，请先运行「启动本地开发.bat」"
    read -n 1 -s -r -p "按任意键退出..."
    exit 1
fi

cmd //c start "Web3D Backend API" cmd //k "cd /d $ROOT\\backend && $PYTHON -m uvicorn app.main:app --host 0.0.0.0 --port 8000"

echo ""
echo "✅ 后端正在启动，新窗口会显示日志。"
echo "   可访问 http://localhost:8000/health 验证。"
echo ""
read -n 1 -s -r -p "按任意键退出..."
