"""
Web3D Backend - 配置管理
Application configuration management
"""
from pydantic_settings import BaseSettings
from typing import List
from pathlib import Path

# ============================================================
# Unified resource paths (single source of truth, established 2026-08-10)
# All model/upload/workspace authoritative origins.
# backend/app/config.py __file__ hierarchy:
#   config.py -> app/ -> backend/ -> web3D(project root)
#   parents[0]=app/  parents[1]=backend/  parents[2]=web3D/
#   So PROJECT_ROOT = __file__.resolve().parents[2]
#
# Docker container detection:
#   In Docker, code lives at /app/app/config.py (Dockerfile.train COPY . /app/).
#   parents[2] would resolve to "/" (container root), which is WRONG.
#   Compose mounts: ./uploads->/app/uploads, ./models->/app/models, ./logs->/app/logs
#   When running inside Docker, _PROJECT_ROOT must be /app instead.
# ============================================================
_CONFIG_FILE = Path(__file__).resolve()
_IS_DOCKER = (_CONFIG_FILE.parts[:3] == ('/', 'app', 'app')) or Path('/.dockerenv').exists()

if _IS_DOCKER:
    # Docker: code at /app/app/config.py, project root = /app
    _PROJECT_ROOT = Path('/app')
else:
    # Local dev: config.py -> app/ -> backend/ -> web3D/
    _PROJECT_ROOT = _CONFIG_FILE.parents[2]

BACKEND_DIR = _PROJECT_ROOT / "backend"
# 模型终态库唯一真源：web3D/models/
MODELS_DIR = _PROJECT_ROOT / "models"
OPENSLAT_DIR = MODELS_DIR / "opensplat"          # OpenSplat 训练/续训最终产物 + _work_*
CONVERTED_DIR = MODELS_DIR / "converted"         # 转换后模型 (webp/sog/ply + meta.json)
SUPERSPLAT_DIR = MODELS_DIR / "supersplat"       # SuperSplat 下载模型
GENERATED_DIR = MODELS_DIR / "generated"         # AI 生成最终模型 (glb 等)
# 临时上传/中间产物（非终态库）：web3D/backend/uploads/
UPLOAD_ROOT = BACKEND_DIR / "uploads"
GEN_UPLOAD_DIR = UPLOAD_ROOT / "generation"
MEDIA_UPLOAD_DIR = UPLOAD_ROOT / "media"
EXPERIMENTAL_UPLOAD_DIR = UPLOAD_ROOT / "experimental"
# 静态资源（前端构建 + viewer 引擎）：web3D/backend/static/
STATIC_DIR = BACKEND_DIR / "static"
# 后端运行日志唯一真源：web3D/backend/logs/（启动脚本 uvicorn/node 必须写入此处）
LOGS_DIR = BACKEND_DIR / "logs"
# OpenSplat 训练/续训日志 + 运行时快照(.runtime.json) + 历史任务(tasks_meta.json)
# 唯一真源：web3D/backend/logs/opensplat/（2026-08-10 迁移自 models/opensplat/_logs/，
# 与统一日志真源 backend/logs/ 保持一致；原 models/opensplat/_logs/ 仅保留作回退/核对）
OPENSLAT_LOGS_DIR = LOGS_DIR / "opensplat"


class Settings(BaseSettings):
    """应用配置类"""
    
    # ==================== 应用配置 ====================
    APP_NAME: str = "Web3D Platform"
    APP_VERSION: str = "1.0.0"
    DEBUG: bool = True
    ENVIRONMENT: str = "development"
    
    # ==================== 服务器配置 ====================
    HOST: str = "0.0.0.0"
    PORT: int = 8000
    WORKERS: int = 4
    
    # ==================== 数据库配置 ====================
    # 开发环境使用SQLite（无需配置）
    # 旧值 "./web3d.db" 相对 backend 启动目录；改为基于 PROJECT_ROOT/backend 的绝对路径，行为不变。
    DATABASE_URL: str = f"sqlite+aiosqlite:///{BACKEND_DIR / 'web3d.db'}"
    # 生产环境使用PostgreSQL
    # DATABASE_URL: str = "postgresql://web3d_user:<your-postgres-password>@localhost:5432/web3d"
    DATABASE_POOL_SIZE: int = 20
    DATABASE_MAX_OVERFLOW: int = 10
    
    # ==================== Redis配置 ====================
    # 开发环境禁用Redis（可选）
    REDIS_URL: str = "redis://localhost:6379/0"
    REDIS_ENABLED: bool = False  # 开发环境禁用
    REDIS_MAX_CONNECTIONS: int = 50
    
    # ==================== JWT配置 ====================
    SECRET_KEY: str = ""
    SECRET_KEY_FALLBACK: str = ""  # 密钥轮转期间双密钥验证
    ALGORITHM: str = "HS256"
    ACCESS_TOKEN_EXPIRE_MINUTES: int = 60
    REFRESH_TOKEN_EXPIRE_DAYS: int = 7
    
    def validate_security(self):
        """
        启动时安全验证
        非DEBUG模式下检查SECRET_KEY配置
        """
        if self.DEBUG:
            return
        
        if not self.SECRET_KEY or len(self.SECRET_KEY) < 32:
            raise ValueError(
                "SECRET_KEY must be set and at least 32 characters long in production mode"
            )
        
        # 已知的开发默认值列表
        dev_defaults = [
            "your-super-secret-key-change-in-production-min-32-chars",
            "change-me-in-production",
            "secret",
            "default",
            "",
        ]
        if self.SECRET_KEY.lower() in [d.lower() for d in dev_defaults]:
            raise ValueError(
                "SECRET_KEY cannot be a development default value in production mode"
            )
    
    # ==================== OAuth2配置 ====================
    GOOGLE_CLIENT_ID: str = ""
    GOOGLE_CLIENT_SECRET: str = ""
    GITHUB_CLIENT_ID: str = ""
    GITHUB_CLIENT_SECRET: str = ""
    
    # ==================== 微信小程序配置 ====================
    WECHAT_APPID: str = ""
    WECHAT_SECRET: str = ""
    
    # ==================== MinIO配置 ====================
    MINIO_ENDPOINT: str = "http://localhost:9000"
    MINIO_ACCESS_KEY: str = "minioadmin"
    MINIO_SECRET_KEY: str = "minioadmin"
    MINIO_SECURE: bool = False
    MINIO_BUCKET_MODELS: str = "web3d-models"
    MINIO_BUCKET_THUMBNAILS: str = "web3d-thumbnails"
    
    # ==================== Celery配置 ====================
    CELERY_BROKER_URL: str = "amqp://guest:guest@localhost:5672//"
    CELERY_RESULT_BACKEND: str = "redis://localhost:6379/1"
    
    # ==================== 邮件配置 ====================
    SMTP_HOST: str = "smtp.gmail.com"
    SMTP_PORT: int = 587
    SMTP_USER: str = ""
    SMTP_PASSWORD: str = ""
    EMAIL_FROM: str = "noreply@web3d.com"
    
    # ==================== CORS配置 ====================
    # 开发期默认白名单（localhost 系列）。生产环境务必通过环境变量覆盖：
    #   CORS_ORIGINS  → 逗号分隔的完整来源列表（如 https://app.your-domain.com）
    #   CORS_EXTRA_ORIGINS → 在默认白名单基础上追加的来源（逗号分隔），不破坏开发默认值
    CORS_ORIGINS: List[str] = [
        "http://localhost:3000",
        "http://localhost:5173",
        "http://localhost:5174",
        "http://localhost:5175",
        "http://localhost:5176",
        "http://localhost:8080",  # 手机端静态预览服务 (mobile-apps/capacitor-app, npm run serve)
        "https://localhost",   # Capacitor Android WebView (androidScheme=https)
        "http://localhost",    # Capacitor Android WebView (androidScheme=http) / 部分 WebView
        "capacitor://localhost",  # Capacitor iOS 默认 scheme（防御性保留）
    ]
    CORS_EXTRA_ORIGINS: List[str] = []  # 生产追加来源（env: CORS_EXTRA_ORIGINS=https://a,https://b）

    # ==================== 前端地址（供后端返回/重定向使用，生产必配） ====================
    # 管理后台前端地址。默认开发期 localhost:5173。生产通过 env: FRONTEND_URL=https://app.your-domain.com
    FRONTEND_URL: str = "http://localhost:5173"
    
    # ==================== 限流配置 ====================
    RATE_LIMIT_PER_HOUR_UNAUTHENTICATED: int = 10000
    RATE_LIMIT_PER_HOUR_USER: int = 1000
    RATE_LIMIT_PER_HOUR_VIP: int = 5000
    
    # ==================== AI 3D生成配置 ====================
    # 生成模式: mock（模拟）| cpu（CPU推理）| gpu（GPU加速）
    GENERATION_MODE: str = "mock"
    
    # CPU模式配置
    CPU_DEVICE: str = "cpu"
    CPU_NUM_THREADS: int = 8
    CPU_BATCH_SIZE: int = 1
    CPU_PRECISION: str = "float32"
    
    # GPU模式配置
    CUDA_DEVICE: int = 0
    GPU_MEMORY_FRACTION: float = 0.8
    GPU_PRECISION: str = "float16"
    
    # TripoSR模型配置
    TRIPROSR_MODEL: str = "VAST-AI/TripoSR"
    TRIPROSR_TARGET_FACES: int = 5000  # CPU建议5000面，GPU可以10000+
    
    # 文件存储路径
    # 旧值 "./uploads" 等相对路径依赖 backend 启动目录，易因工作目录变化找不到文件。
    # 已统一为基于 PROJECT_ROOT 的绝对路径（见文件顶部常量）。
    UPLOAD_DIR: str = str(UPLOAD_ROOT)
    GENERATION_OUTPUT_DIR: str = str(GEN_UPLOAD_DIR)
    MODEL_CACHE_DIR: str = str(BACKEND_DIR / "cache" / "models")

    # ─── 统一资源目录（绝对路径，供 service 层直接引用，替代散落 parent.parent）───
    PROJECT_ROOT: str = str(_PROJECT_ROOT)
    MODELS_DIR: str = str(MODELS_DIR)
    OPENSLAT_DIR: str = str(OPENSLAT_DIR)
    CONVERTED_DIR: str = str(CONVERTED_DIR)
    SUPERSPLAT_DIR: str = str(SUPERSPLAT_DIR)
    GENERATED_DIR: str = str(GENERATED_DIR)
    # 日志唯一真源（启动脚本 uvicorn/node 日志落点，禁止写 backend 根或 web3D 根）
    LOGS_DIR: str = str(LOGS_DIR)
    # OpenSplat 训练/续训日志 + 运行时快照 + 历史任务（统一落 backend/logs/opensplat）
    OPENSLAT_LOGS_DIR: str = str(OPENSLAT_LOGS_DIR)
    
    # ==================== 腾讯混元3D云端API配置 ====================
    # 运行模式：mock=模拟模式（开发测试），cloud=云端模式（生产环境）
    HUNYUAN3D_MODE: str = "mock"
    
    # 旧配置（已废弃，保留兼容）
    HUNYUAN3D_CLOUD_API_KEY: str = ""  # 腾讯云API密钥（旧版sk-格式，已不再使用）
    HUNYUAN3D_CLOUD_MODEL: str = "hy-3d-3.0"  # 默认模型版本（旧版）
    
    # 新配置（腾讯云标准API 3.0）
    HUNYUAN3D_SECRET_ID: str = ""  # 腾讯云SecretId
    HUNYUAN3D_SECRET_KEY: str = ""  # 腾讯云SecretKey
    HUNYUAN3D_API_VERSION: str = "rapid"  # API版本：rapid=标准版，pro=专业版
    HUNYUAN3D_ENDPOINT: str = "domestic"  # API站点：domestic=国内站，intl=国际站
    
    # ==================== 阿里通义3D云端API配置 ====================
    TONGYI3D_API_KEY: str = ""           # 阿里云DashScope API Key
    TONGYI3D_MODEL: str = "tongyi-3d-v1" # 通义3D模型版本
    TONGYI3D_ENDPOINT: str = "dashscope.aliyuncs.com"  # DashScope API 端点
    TONGYI3D_ENABLED: bool = False       # 是否启用通义3D

    # ==================== AI LLM 大模型配置（AI 参数顾问）====================
    # 统一开关：启用后 AI 智能层可调用大模型做参数调优（默认规则策略仍作兜底）
    AI_LLM_ENABLED: bool = True
    # 默认供应商：aliyun / deepseek
    AI_LLM_PROVIDER: str = "aliyun"

    # 阿里百炼（专属业务空间，OpenAI 兼容协议）
    AI_ALIYUN_API_KEY: str = ""
    AI_ALIYUN_BASE_URL: str = "https://ws-s87tynyoreq1ewv6.cn-beijing.maas.aliyuncs.com/compatible-mode/v1"
    AI_ALIYUN_MODEL: str = "qwen-plus"

    # DeepSeek（OpenAI 兼容协议）
    AI_DEEPSEEK_API_KEY: str = ""
    AI_DEEPSEEK_BASE_URL: str = "https://api.deepseek.com/v1"
    AI_DEEPSEEK_MODEL: str = "deepseek-chat"

    # ==================== LLM 模型配置加密（AI 助手模型 Key Fernet）====================
    # 必须固定写入 .env（LLM_KEY_ENCRYPTION_KEY=...），否则 crypto 用进程内随机 key，
    # 重启后所有已存密文（llm_model_configs.api_key_enc）无法解密（P0 铁律，v0.2.18 教训）。
    LLM_KEY_ENCRYPTION_KEY: str = ""

    # ==================== TRELLIS.2 配置 ====================
    TRELLIS2_HF_TOKEN: str = ""          # HuggingFace API Token
    TRELLIS2_HF_MODEL: str = "microsoft/TRELLIS.2"  # HuggingFace 模型名
    TRELLIS2_DEPLOY_MODE: str = "huggingface"  # 部署模式：huggingface/docker/local
    TRELLIS2_DOCKER_URL: str = "http://localhost:7860"  # Docker自部署地址
    TRELLIS2_ENABLED: bool = False       # 是否启用 TRELLIS.2

    # ==================== Gamba 配置 ====================
    GAMBA_HF_TOKEN: str = ""             # HuggingFace API Token
    GAMBA_HF_MODEL: str = "SkyworkAI/Gamba"  # HuggingFace 模型名
    GAMBA_DOCKER_URL: str = "http://localhost:7861"  # Docker自部署地址
    GAMBA_OUTPUT_FORMAT: str = "ply"     # 输出格式：ply/splat/glb/all
    GAMBA_ENABLED: bool = False          # 是否启用 Gamba

    # ==================== SF3D 配置 ====================
    SF3D_MODE: str = "mock"              # 运行模式：mock/real
    SF3D_ENABLED: bool = False           # 是否启用 SF3D

    # ==================== InstantMesh 配置 ====================
    INSTANTMESH_MODE: str = "mock"       # 运行模式：mock/real
    INSTANTMESH_ENDPOINT: str = "http://localhost:8085"  # 服务端点
    INSTANTMESH_ENABLED: bool = False    # 是否启用 InstantMesh

    # ==================== TripoSR 配置 ====================
    TRIPOSR_MODE: str = "mock"           # 运行模式：mock/real
    TRIPOSR_ENDPOINT: str = "http://localhost:8084"  # 服务端点
    TRIPOSR_ENABLED: bool = False        # 是否启用 TripoSR

    # ==================== Node.js 转换服务配置 ====================
    # 🔴 微服务目录：services/splat-convert-service/（原名 backend-node/ 已重命名删除）
    #    前端【不】直接调用此地址，全部经 Python 后端 model_convert.py → splat_client.py 中转
    NODE_SERVICE_URL: str = "http://localhost:3001"  # splat-transform Node.js 服务地址（GPU 加速格式转换）

    # ==================== 前端动态发现后端地址 ====================
    # 部署时可在 .env 或环境变量设置，前端 bootstrap 会优先读取此值作为 api_base_url
    API_BASE_URL: str = ""
    
    class Config:
        env_file = ".env"
        case_sensitive = True
        extra = "ignore"  # 允许 Ssettings 中未定义的额外字段（如 VERSION_*）
        protected_namespaces = ()  # 禁用受保护命名空间检查，避免 model_ 前缀警告


# 创建全局配置实例
settings = Settings()
