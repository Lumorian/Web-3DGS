#!/usr/bin/env bash
# ═════════════════════════════════════════════════════════════════════════
# Web3D 离线一键部署脚本（方式 B：镜像 tar + 预构建 dist，不依赖源码）
# 适用：客户 Linux 服务器已装 Docker，交付包已解压到本目录。
# 用法：
#   ./deploy.sh           离线部署（load 镜像 + 启动）
#   ./deploy.sh --stop    停止所有容器
#   ./deploy.sh --logs    查看后端日志
#   ./deploy.sh --reload  重新加载镜像并重启（更新交付包后）
# ═════════════════════════════════════════════════════════════════════════
set -e

RED='\033[0;31m'; GREEN='\033[0;32m'; YELLOW='\033[1;33m'; NC='\033[0m'
info()  { echo -e "${GREEN}[INFO]${NC} $1"; }
warn()  { echo -e "${YELLOW}[WARN]${NC} $1"; }
error() { echo -e "${RED}[ERROR]${NC} $1"; exit 1; }

PROJECT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
BACKEND_DIR="$PROJECT_ROOT/backend"
IMAGES_DIR="$BACKEND_DIR/images"
COMPOSE_FILE="docker-compose.offline.yml"

ACTION="deploy"
for arg in "$@"; do
  case "$arg" in
    --stop)    ACTION="stop" ;;
    --logs)    ACTION="logs" ;;
    --reload)  ACTION="reload" ;;
    -h|--help) grep '^#' "$0" | sed 's/^#\s*//'; exit 0 ;;
  esac
done

# 前置检查
if ! command -v docker >/dev/null 2>&1; then
  error "未检测到 Docker，请先安装：curl -fsSL https://get.daocloud.io/docker | sh"
fi
if ! docker compose version >/dev/null 2>&1; then
  error "未检测到 Docker Compose（v2）。请升级 Docker 到含 compose 插件的版本。"
fi
info "Docker $(docker --version | awk '{print $3}') 就绪"

cd "$BACKEND_DIR"

if [ "$ACTION" = "stop" ]; then
  info "停止所有容器..."
  docker compose -f "$COMPOSE_FILE" down
  info "已停止"
  exit 0
fi

if [ "$ACTION" = "logs" ]; then
  docker compose -f "$COMPOSE_FILE" logs -f web3d-backend
  exit 0
fi

# 加载离线镜像
if [ ! -d "$IMAGES_DIR" ]; then
  error "未找到镜像目录：$IMAGES_DIR（请确认交付包已完整解压）"
fi
info "加载离线镜像（首次较慢）..."
for f in "$IMAGES_DIR"/*.tar; do
  [ -e "$f" ] || continue
  info "加载 $(basename "$f") ..."
  docker load -i "$f"
done

# 启动容器
info "启动容器..."
docker compose -f "$COMPOSE_FILE" up -d
sleep 8
docker compose -f "$COMPOSE_FILE" ps

# 自检（带重试，避免冷启动误报）
info "部署自检（后端冷启动较慢，最多等待 90 秒）..."
OK_B=0
for i in $(seq 1 45); do
  if curl -fsS http://localhost:8000/health >/dev/null 2>&1; then
    OK_B=1; break
  fi
  sleep 2
done
if [ "$OK_B" = "1" ]; then
  info "✓ 后端 API 健康 (http://localhost:8000/health)"
else
  warn "✗ 后端 API 90 秒内未响应，请查看日志：./deploy.sh --logs"
fi
if curl -fsS http://localhost/ >/dev/null 2>&1; then
  info "✓ 前端已可访问 (http://<服务器IP>/)"
else
  warn "✗ Nginx 未响应，请检查 80 端口是否被占用"
fi
echo ""
info "手机端访问：直接用浏览器打开 http://<服务器IP>/ 即可（同域反代，无需配置端口）"
