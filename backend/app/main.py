"""
Web3D Backend - 应用入口
FastAPI application entry point
"""
from fastapi import FastAPI
from fastapi.responses import RedirectResponse
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from loguru import logger
import os
import uuid
import asyncio
from datetime import datetime

from dotenv import load_dotenv
load_dotenv()  # 加载 backend/.env，确保 OPENSPLAT_REAL 等变量生效

from app.config import settings
from app.database import engine, Base
from app.api.v1 import auth, users, models, templates, generation, experimental, quota, website, tenants, model_pipeline, pages, supersplat, model_convert, weather
from app.api.v1 import render_engines as render_engines_router
from app.api.v1 import official_repos as official_repos_router
from app.api.v1 import audit_logs as audit_logs_router
from sqlalchemy import text as sa_text
from app.api.v1 import settings as settings_router
from app.api.v1 import system as system_router
from app.api.v1 import db_migrate as db_migrate_router
from app.api.v1 import preview as preview_router
from app.core.redis_client import get_redis_manager
from app.core.task_store import RedisTaskStore, MemoryTaskStore, set_task_store
from app.core.rate_limiter import setup_rate_limiting
from app.utils.model_path import get_project_root
from app.core.tenant_middleware import TenantResolverMiddleware
from app.core.tenant_filter import install_tenant_filter
from starlette.middleware.base import BaseHTTPMiddleware
from starlette.responses import Response


# ============================================================================
# /static-models 安全白名单中间件（★ 高频踩坑点，务必理解后再改）
# ----------------------------------------------------------------------------
# 背景：整个项目根目录 models/ 被挂载到 URL 前缀 /static-models（见下方 mount）。
#       models/ 里除了成品 PLY，还含大量训练中间产物：
#         models/opensplat/_work_<uid>/nerf_project/images/*.jpg  ← 用户原始上传图
#         models/opensplat/_work_<uid>/nerf_project/sparse/0/      ← COLMAP 相机/点云
#      若不限制扩展名，任何人拼 URL 就能下载别人的原图（隐私泄露）。
#
# 因此：本中间件只放行 3D 模型二进制，其余一律 404。
#   ✅ 放行：.ply .splat .spz .sog .glb .gltf .obj .fbx .stl .drc .bin
#   ❌ 拦截：.json（含 meta.json）、.jpg/.png（原图）、目录浏览、_work_ 目录等
#
# ⚠️ 重要推论（2026-08-09 确认）：
#    - meta.json / lod-meta.json / *.webp 纹理【无法】经 /static-models 直接访问，
#      必须通过后端 API（sog_service / models.py 导入接口）读取或代理。
#    - 这正是"流式模型"必须走专用 API 而非裸 URL 的原因。
# ============================================================================
_STATIC_MODELS_ALLOWED_EXTS = {
    '.ply', '.splat', '.spz', '.sog', '.glb', '.gltf', '.obj', '.fbx', '.stl', '.drc', '.bin',
}


# ★ 流式渲染必需：这些子目录下的 meta.json 是合法的流式索引（描述 webp 分片布局），
#   不含敏感信息，必须放行，否则 SuperSplat 引擎拉到空响应 → 黑屏。
#   其余 _work_*/原图/其它 .json 仍按白名单拦截。
_STATIC_MODELS_JSON_ALLOWED_PREFIXES = (
    '/static-models/converted/',
    '/static-models/supersplat/',
)


class StaticModelsGuardMiddleware(BaseHTTPMiddleware):
    """/static-models 扩展名白名单：仅放行 3D 模型文件，拦截图片/_work_ 目录等。

    例外：converted/ 与 supersplat/ 子目录下的 meta.json 与 .webp 分片是流式渲染必需的
    资源（meta.json 描述布局，webp 是 SOG 纹理分片），必须放行，否则 SuperSplat 引擎
    报 'Unexpected end of JSON input' 或 404 导致黑屏。
    原始上传图在 opensplat/_work_*/images/ 下（路径不含 converted/ 或 supersplat/），
    故放行这两个前缀不会泄露用户原图。
    """

    async def dispatch(self, request, call_next):
        path = request.url.path
        if path.startswith('/static-models'):
            ext = os.path.splitext(path)[1].lower()
            if ext not in _STATIC_MODELS_ALLOWED_EXTS:
                in_allowed_prefix = any(
                    path.startswith(p) for p in _STATIC_MODELS_JSON_ALLOWED_PREFIXES
                )
                if in_allowed_prefix:
                    fname = os.path.basename(path).lower()
                    # 放行 meta.json（流式索引）与 .webp（SOG 纹理分片）
                    if ext == '.json' and fname == 'meta.json':
                        pass  # 放行
                    elif ext == '.webp':
                        pass  # 放行流式纹理分片
                    else:
                        return Response(status_code=404)
                else:
                    # 非模型文件（含 _work_* 原始图片、其它 .json、目录浏览）→ 拒绝
                    return Response(status_code=404)
        return await call_next(request)


async def _ensure_streaming_format_constraint(session) -> None:
    """
    SQLite 迁移: 确保 models_3d 表的 format CHECK 约束包含 'streaming'。
    由于 SQLite 不支持 ALTER TABLE ... ADD CONSTRAINT，使用 PRAGMA writable_schema 直接修改 sqlite_master。
    跳过无法继续的异常.
    """
    db_url = str(engine.url)
    if 'sqlite' not in db_url:
        return  # PostgreSQL 等使用 ALTER TYPE ... ADD VALUE，暂不在此处理

    try:
        result = await session.execute(sa_text(
            "SELECT sql FROM sqlite_master WHERE type='table' AND name='models_3d'"
        ))
        row = result.fetchone()
        if not row or not row[0]:
            return  # 表尚未创建

        sql: str = row[0]
        if "'streaming'" in sql:
            return  # 已迁移

        old_enum = "'glb', 'gltf', 'fbx', 'obj', 'ply', 'splat', 'stl', 'spz', 'sog', 'compressed.ply'"
        new_enum = old_enum + ", 'streaming'"
        if old_enum not in sql:
            logger.warning("[Migration] Cannot find old format ENUM in table DDL, skipping")
            return

        updated_sql = sql.replace(old_enum, new_enum)
        await session.execute(sa_text("PRAGMA writable_schema=1"))
        await session.execute(
            sa_text("UPDATE sqlite_master SET sql=:new_sql WHERE type='table' AND name='models_3d'"),
            {"new_sql": updated_sql}
        )
        await session.execute(sa_text("PRAGMA writable_schema=0"))
        await session.execute(sa_text("PRAGMA schema_version=0"))
        await session.commit()
        logger.info("[Migration] ✓ 'streaming' added to models_3d format CHECK constraint")
    except Exception:
        # writable_schema 可能在较新 SQLite 版本中被限制，回滚后不阻碍启动
        await session.rollback()
        logger.warning("[Migration] Failed to add 'streaming' via writable_schema; import may fail for streaming format")


def create_application() -> FastAPI:
    """创建FastAPI应用实例"""
    
    application = FastAPI(
        title=settings.APP_NAME,
        version=settings.APP_VERSION,
        description="Web3D Platform API - 3D模型生成与管理平台",
        docs_url="/docs" if settings.DEBUG else None,
        redoc_url="/redoc" if settings.DEBUG else None,
        # 关闭尾斜杠重定向，防止 axios 跟随 307 时丢失 Authorization header
        redirect_slashes=False,
    )
    
    # 先注册API路由（确保优先级高于静态文件）
    application.include_router(auth.router, prefix="/api/v1/auth", tags=["认证"])
    application.include_router(users.router, prefix="/api/v1/users", tags=["用户"])
    application.include_router(models.router, prefix="/api/v1/models", tags=["3D模型"])
    application.include_router(templates.router, prefix="/api/v1/templates", tags=["模板"])
    application.include_router(generation.router, prefix="/api/v1", tags=["3D生成"])
    application.include_router(experimental.router, prefix="/api/v1", tags=["实验性功能"])
    application.include_router(quota.router, prefix="/api/v1", tags=["额度管理"])
    application.include_router(settings_router.router, prefix="/api/v1/settings", tags=["系统设置"])
    
    # SuperSplat 模型下载路由
    application.include_router(supersplat.router, prefix="/api/v1/settings", tags=["SuperSplat下载"])
    
    # 模型格式转换路由
    application.include_router(model_convert.router, prefix="/api/v1/settings", tags=["模型转换"])
    
    # 租户管理路由（仅平台管理员）
    application.include_router(tenants.router, prefix="/api/v1/tenants", tags=["租户管理"])
    
    # 模型优化管线路由
    application.include_router(model_pipeline.router, prefix="/api/v1/models", tags=["模型优化"])

    # 页面搭建器路由
    application.include_router(pages.router, prefix="/api/v1/pages", tags=["页面搭建器"])
    
    # 官网模板系统路由
    application.include_router(website.nav_router, prefix="/api/v1")
    application.include_router(website.template_router, prefix="/api/v1")
    application.include_router(website.component_router, prefix="/api/v1")
    application.include_router(website.public_router, prefix="/api/v1")
    
    # 模型预览数据（轻量点云，无认证）
    application.include_router(preview_router.router, prefix="/api/v1", tags=["模型预览"])
    
    # 系统状态/连通性测试（无认证）
    application.include_router(system_router.router, prefix="/api/v1/system", tags=["系统"])

    # 数据库迁移（SQLite -> PostgreSQL，仅管理员）
    application.include_router(db_migrate_router.router, prefix="/api/v1", tags=["数据库迁移"])

    # 审计日志路由（仪表盘最近活动）
    application.include_router(audit_logs_router.router, prefix="/api/v1/audit-logs", tags=["审计日志"])

    # 渲染引擎插件化与版本控制（无认证，前端统一解析层消费）
    application.include_router(render_engines_router.router, prefix="/api/v1", tags=["渲染引擎"])

    # PlayCanvas 官方套件同步清单（引擎中心「官方套件」备份说明）
    application.include_router(official_repos_router.router, prefix="/api/v1", tags=["官方套件"])

    # 媒体处理路由（视频抽帧工具）
    from app.api.v1 import media as media_router
    application.include_router(media_router.router, prefix="/api/v1", tags=["媒体处理"])

    # Agent LLM 代理（DeepSeek/阿里 Function Calling 网关，前端智能体调用）
    from app.api.v1 import llm_agent as llm_agent_router
    application.include_router(llm_agent_router.router, prefix="/api/v1", tags=["Agent LLM 代理"])

    # LLM 模型配置（AI 助手多模型自建，Key 加密存储）
    from app.api.v1 import llm_models as llm_models_router
    application.include_router(llm_models_router.router, prefix="/api/v1", tags=["LLM 模型配置"])

    # 资源工具域网关（AI 调 CLI/API/SDK，安全沙箱 + 全量审计）
    from app.api.v1 import resource as resource_router
    application.include_router(resource_router.router, prefix="/api/v1", tags=["资源工具域"])

    # 数字孪生看板（园区 3DGS 看板数据源，可选鉴权）
    from app.api.v1 import dashboard as dashboard_router
    application.include_router(dashboard_router.router, prefix="/api/v1", tags=["数字孪生看板"])

    # 本地-远程同步端点（offline-first mobile sync，零破坏：仅新增）
    from app.api.v1 import sync as sync_router
    application.include_router(sync_router.router, prefix="/api/v1", tags=["数据同步"])

    # 天气城市清单（园区大屏天气接入：公开数据，无认证，仅只读）
    application.include_router(weather.router, tags=["天气"])

    # 健康检查端点
    @application.get("/health")
    async def health_check():
        return {
            "status": "healthy",
            "version": settings.APP_VERSION,
            "environment": settings.ENVIRONMENT
        }
    
    # 根路径：显示服务信息并链接到文档
    @application.get("/")
    async def root():
        """
        根路径：返回Web3D Platform API服务信息
        访问 http://localhost:8000/docs 查看完整API文档
        """
        return {
            "service": settings.APP_NAME,
            "version": settings.APP_VERSION,
            "status": "running",
            "environment": settings.ENVIRONMENT,
            "docs": "/docs",
            "health": "/health",
            "admin_frontend": f"{settings.FRONTEND_URL}/admin/login",
            "message": "Web3D Platform API 服务正常运行中。请访问 /docs 查看API文档，或访问前端管理后台。"
        }
    
    # 根路径重定向到登录页
    @application.get("/login.html")
    async def redirect_to_login():
        return RedirectResponse(url="/app/login.html")
    
    # 管理后台根路径重定向
    @application.get("/admin")
    async def redirect_to_admin():
        return RedirectResponse(url="/app/login.html")
    
    # 配置CORS（合并默认白名单与生产追加来源，env: CORS_EXTRA_ORIGINS 可扩展，不破坏开发默认值）
    _cors_origins = list(settings.CORS_ORIGINS)
    if getattr(settings, "CORS_EXTRA_ORIGINS", None):
        _cors_origins = _cors_origins + list(settings.CORS_EXTRA_ORIGINS)
    application.add_middleware(
        CORSMiddleware,
        allow_origins=_cors_origins,
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )
    
    # 配置租户解析中间件（在CORS之后、限流之前）
    application.add_middleware(TenantResolverMiddleware)

    # ★ 商业级安全：/static-models 扩展名白名单（防 _work_* 原图泄露）
    application.add_middleware(StaticModelsGuardMiddleware)
    
    # 配置限流中间件
    setup_rate_limiting(application)
    
    # 最后挂载静态文件到子路径（避免拦截API）
    static_dir = os.path.join(os.path.dirname(__file__), "..", "static")
    if os.path.exists(static_dir):
        # ★ v6: 自定义 StaticFiles 修正 3D 格式的 MIME（GLB/GLTF/SPZ/PLY/SPLAT）
        from fastapi.staticfiles import StaticFiles
        from starlette.responses import Response
        from starlette.exceptions import HTTPException as StarletteHTTPException
        import mimetypes

        # 补全 mimetypes 表
        mimetypes.add_type('model/gltf-binary', '.glb')
        mimetypes.add_type('model/gltf+json', '.gltf')
        mimetypes.add_type('application/octet-stream', '.spz')
        mimetypes.add_type('application/octet-stream', '.ply')
        mimetypes.add_type('application/octet-stream', '.splat')
        mimetypes.add_type('application/octet-stream', '.sog')
        mimetypes.add_type('application/octet-stream', '.ksplat')
        mimetypes.add_type('model/obj', '.obj')
        mimetypes.add_type('model/stl', '.stl')
        # 流式纹理需要正确 MIME
        mimetypes.add_type('image/webp', '.webp')
        mimetypes.add_type('application/json', '.json')
        mimetypes.add_type('application/wasm', '.wasm')

        class FixedMimeStaticFiles(StaticFiles):
            """修正 3D 模型文件的 MIME + 静态资源缓存优化"""
            def file_response(self, *args, **kwargs):
                resp = super().file_response(*args, **kwargs)
                # 从路径猜 mime
                fp = str(args[0]) if args else kwargs.get('full_path', '')
                if fp:
                    mt, _ = mimetypes.guess_type(fp)
                    if mt:
                        resp.headers['content-type'] = mt
                    # ★ 3D 模型文件 + 纹理长期缓存（不可变内容，版本通过 URL 更新管理）
                    ext = os.path.splitext(fp)[1].lower()
                    if ext in ('.splat', '.ply', '.spz', '.ksplat', '.sog', '.glb', '.gltf', '.webp'):
                        resp.headers['Cache-Control'] = 'public, max-age=86400, immutable'
                    elif ext in ('.json',):
                        resp.headers['Cache-Control'] = 'public, max-age=300'
                    elif ext in ('.html', '.js', '.css'):
                        # ★ 静态脚本/样式用 no-cache：浏览器每次都向服务器验证（304 即可），
                        #   避免改完 viewer26 后用户浏览器磁盘缓存命中导致修复不生效
                        resp.headers['Cache-Control'] = 'no-cache, must-revalidate'
                return resp

        # --- /app → web3D/backend/static/ ---
        # 前端构建产物（dist）+ viewer26 引擎等。html=True 支持 SPA 入口。
        application.mount("/app", FixedMimeStaticFiles(directory=static_dir, html=True), name="static")
        logger.info(f"Static files mounted from: {static_dir} (with fixed MIME for 3D formats)")
    else:
        # Docker 容器内路径（/app/static）
        static_dir_docker = "/app/static"
        if os.path.exists(static_dir_docker):
            application.mount("/app", StaticFiles(directory=static_dir_docker, html=True), name="static")
            logger.info(f"Static files mounted from: {static_dir_docker}")
        else:
            logger.warning(f"Static directory not found")
    
    # ===========================================================================
    # 静态文件挂载总表（★ 2026-08-09 固化，改路径前必看）
    # ---------------------------------------------------------------------------
    # __file__ = backend/app/main.py
    #   os.path.dirname(__file__)               = backend/app
    #   .parent                                 = backend
    #   .parent.parent                          = web3D (项目根)
    # 所以"上溯 3 层"的写法正确指向项目根目录。
    #
    # | URL 前缀            | 真实磁盘目录（绝对路径）                    | 用途              |
    # |---------------------|-------------------------------------------|-------------------|
    # | /app/**             | web3D/backend/static/                     | 前端构建产物+viewer|
    # | /generation-models  | web3D/backend/uploads/generation/         | AI 生成模型        |
    # | /static-models/**   | web3D/models/  ← 项目根(非backend!)       | 画廊/OpenSplat 主库|
    # | /static/previews/** | web3D/previews/                           | 降采样预览         |
    # | /supersplat-models  | web3D/models/supersplat/                  | SuperSplat 下载模型|
    #
    # ⚠️ 高频踩坑：/static-models 指向的是【项目根 models/】，
    #    不是 backend/models/！backend/models/ 下只有残留 _work_refine_*。
    #    真实 OpenSplat 产物在 web3D/models/opensplat/（82 ply + 39 log）。
    # ===========================================================================

    # --- /generation-models → web3D/backend/uploads/generation/ ---
    gen_models_dir = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "uploads", "generation")
    gen_models_dir_abs = os.path.abspath(gen_models_dir)
    if os.path.exists(gen_models_dir_abs):
        application.mount("/generation-models", StaticFiles(directory=gen_models_dir_abs), name="generation-models")
        logger.info(f"Generation models mounted from: {gen_models_dir_abs}")
    else:
        logger.warning(f"Generation models directory not found: {gen_models_dir_abs}")


    # ========== /static-models → 项目根 web3D/models/ ==========
    # 前端画廊页面可直接访问 /static-models/opensplat/xxx.ply 等模型二进制。
    # 需同时配置 Vite proxy：/static-models -> http://localhost:8000/static-models
    # 注意：受上方 StaticModelsGuardMiddleware 白名单约束，仅 3D 模型扩展名可访问，
    #      meta.json / *.webp / 原图一律 404（见中间件注释）。
    # ★ 统一走 get_project_root()（容器侧 PROJECT_ROOT=/app，开发侧沿用 4 层=web3D/），
    #   禁止再手写 dirname 层数（容器内少一级 backend/，手写会偏移到 /models 而非 /app/models）。
    models_dir_abs = str(get_project_root() / "models")
    if os.path.exists(models_dir_abs):
        # ★ v6: 复用 FixedMimeStaticFiles 修正 GLB/PLY/SPZ 等 3D 格式的 MIME
        application.mount("/static-models", FixedMimeStaticFiles(directory=models_dir_abs), name="static-models")
        logger.info(f"Static models mounted from: {models_dir_abs} (with fixed MIME)")
    else:
        logger.warning(f"Models directory not found: {models_dir_abs}")

    # ========== /static/previews → 项目根 previews/ ==========
    # 降采样预览模型。统一走 get_project_root()（容器=/app/previews，开发=web3D/previews）。
    previews_dir_abs = str(get_project_root() / "previews")
    if os.path.exists(previews_dir_abs):
        application.mount("/static/previews", StaticFiles(directory=previews_dir_abs), name="previews")
        logger.info(f"Previews mounted from: {previews_dir_abs}")
    else:
        logger.warning(f"Previews directory not found: {previews_dir_abs}")

    # ========== /supersplat-models → 项目根 models/supersplat/ ==========
    # SuperSplat 下载/转换后的模型（含 meta.json + *.webp 流式分片）存放目录。
    # 统一走 get_project_root()（容器=/app/models/supersplat，开发=web3D/models/supersplat），
    # 与 supersplat_service.OUTPUT_ROOT 保持一致。
    supersplat_models_dir_abs = str(get_project_root() / "models" / "supersplat")
    if os.path.exists(supersplat_models_dir_abs):
        application.mount("/supersplat-models", StaticFiles(directory=supersplat_models_dir_abs), name="supersplat-models")
        logger.info(f"SuperSplat models mounted from: {supersplat_models_dir_abs}")
    else:
        logger.warning(f"SuperSplat models directory not found: {supersplat_models_dir_abs}")
    
    # 启动事件
    @application.on_event("startup")
    async def startup_event():
        logger.info(f"Starting {settings.APP_NAME} v{settings.APP_VERSION}")
        logger.info(f"Environment: {settings.ENVIRONMENT}")

        # 注册租户查询自动过滤器
        install_tenant_filter()
        logger.info("Tenant query filter installed")

        # 0. 安全启动验证
        try:
            settings.validate_security()
            logger.info("Security validation passed")
        except ValueError as e:
            logger.error(f"Security validation failed: {e}")
            if not settings.DEBUG:
                raise

        # 1. 初始化Redis连接
        redis_manager = get_redis_manager()
        redis_connected = await redis_manager.connect()

        # 2. 初始化TaskStore（Redis可用则用Redis，否则回退到内存）
        if redis_connected and redis_manager.redis is not None:
            task_store = RedisTaskStore(redis_manager.redis)
            logger.info("[Startup] Using RedisTaskStore for task state persistence")
        else:
            task_store = MemoryTaskStore()
            logger.info("[Startup] Using MemoryTaskStore (Redis unavailable or disabled)")

        set_task_store(task_store)

        # 3. 同步数据库表结构（建缺失表 + 给已存在表补缺失列）
        #     生产模式也必须执行：create_all 不会给旧表加新列，残留数据卷 /
        #     镜像升级会导致 schema 漂移（"column does not exist"），前端接口全废。
        #     此处做幂等 schema 同步，保证 ORM 模型与库表始终一致。
        try:
            from app.database.schema_sync import sync_schema
            await sync_schema(engine)
            logger.info("Database schema synced (tables + columns)")
        except Exception as e:
            logger.error(f"Schema sync failed: {e}")

        # 3.0 迁移: 确保 model_annotations 标注表存在（幂等，零破坏；生产 DEBUG=False 也建，
        #    否则写标注端点 500、viewer-settings 读空）
        try:
            from app.models.annotation import Annotation
            async with engine.begin() as conn:
                await conn.run_sync(Base.metadata.create_all, tables=[Annotation.__table__])
            logger.info("[Startup] model_annotations table ensured")
        except Exception as e:
            logger.warning(f"model_annotations table migration skipped: {e}")

        # 3.1 迁移: 确保 models_3d 表 format 列支持 'streaming'（SQLite CHECK约束修复）
        try:
            from app.database import async_session_maker
            async with async_session_maker() as session:
                await _ensure_streaming_format_constraint(session)
        except Exception as e:
            logger.warning(f"Streaming format migration skipped: {e}")

        # 3.2 自愈: 修复 models_3d 中 model_url 与磁盘目录不一致的 404（如漏写子目录 /static-models/xxx.sog）
        try:
            from app.utils.model_path import repair_model_urls
            fixed = await repair_model_urls()
            if fixed:
                logger.info(f"[Startup] 自愈修复 {fixed} 条模型 model_url 路径（与磁盘目录对齐）")
        except Exception as e:
            logger.warning(f"Model URL repair skipped: {e}")

        # 3.5 加载数据库中的 API 密钥覆盖配置
        try:
            from app.services.model_versions import model_versions
            await model_versions.load_db_secrets()
        except Exception as e:
            logger.warning(f"Failed to load DB API key overrides: {e}")

        # 3.6 启动时孤儿任务清理：扫描 running/queued/paused 但进程已死的任务，标记 failed
        try:
            from app.api.v1.model_convert import _cleanup_orphan_tasks
            await _cleanup_orphan_tasks()
        except Exception as e:
            logger.warning(f"Orphan task cleanup skipped: {e}")

        # 4. 自动创建默认管理员账号（如果不存在）
        try:
            from app.database import async_session_maker
            from app.models.user import User
            from app.core.security import get_password_hash
            from sqlalchemy import select
            async with async_session_maker() as session:
                result = await session.execute(select(User).where(User.username == "admin"))
                admin_user = result.scalar_one_or_none()
                bootstrap_password = os.getenv("ADMIN_BOOTSTRAP_PASSWORD", "")
                if not admin_user and bootstrap_password:
                    admin_user = User(
                        id=str(uuid.uuid4()),
                        username="admin",
                        email="admin@web3d.com",
                        password_hash=get_password_hash(bootstrap_password),
                        role="admin",
                        status="active",
                    )
                    session.add(admin_user)
                    await session.commit()
                    logger.info("Default admin user created: admin")
                elif not admin_user:
                    logger.warning("Default admin not created: set ADMIN_BOOTSTRAP_PASSWORD and restart")
                else:
                    logger.debug("Admin user already exists, skipping seed")
        except Exception as e:
            logger.warning(f"Failed to seed admin user: {e}")

        # 5. 可选：开箱即用数据自同步（AUTO_MIGRATE_SEED）
        #    部署时若挂载了开发机导出的 seed SQLite（如 /app/seed/web3d.db），
        #    且本服务目标库为 PostgreSQL，则在后台自动把开发数据同步进客户库，
        #    实现「客户解压即拥有与开发环境完全一致的数据」。失败不致命。
        seed_path = os.getenv("AUTO_MIGRATE_SEED")
        if seed_path and not settings.DATABASE_URL.startswith("sqlite"):
            if not os.path.exists(seed_path):
                logger.info(f"[AutoSeed] 跳过：seed 文件不存在 {seed_path}")
            else:
                async def _auto_migrate_seed():
                    from app.database.migrate import migrate_sqlite_to_pg
                    import sqlite3, hashlib

                    # ---- 仅首次 / 版本变化才灌库：彻底隔离，保护客户对 34 模型的编辑 ----
                    # 种子版本 = 种子库 models_3d 主键集合的哈希；模型集变化（重新打包）即自动变版。
                    # 目标库建 seed_state 标记表记录已灌版本；版本一致则跳过，绝不覆盖客户数据。
                    seed_version = None
                    force = os.getenv("FORCE_RESEED", "").lower() in ("1", "true", "yes")
                    try:
                        sc = sqlite3.connect(seed_path)
                        ids = [r[0] for r in sc.execute("SELECT id FROM models_3d ORDER BY id").fetchall()]
                        sc.close()
                        seed_version = hashlib.sha256(",".join(ids).encode("utf-8")).hexdigest()[:16]
                    except Exception as e:
                        logger.warning(f"[AutoSeed] 读取种子版本失败，将强制同步: {e}")

                    if seed_version is not None and not force:
                        try:
                            async with engine.begin() as conn:
                                await conn.execute(sa_text(
                                    "CREATE TABLE IF NOT EXISTS seed_state ("
                                    "  id INTEGER PRIMARY KEY, seed_version VARCHAR(64), seeded_at TEXT)"
                                ))
                                row = (await conn.execute(
                                    sa_text("SELECT seed_version FROM seed_state WHERE id = 1")
                                )).fetchone()
                            if row is not None and row[0] == seed_version:
                                logger.info(f"[AutoSeed] 已灌入种子版本 {seed_version}，跳过（保护客户数据）")
                                return
                        except Exception as e:
                            logger.warning(f"[AutoSeed] 读取种子标记失败，将强制同步: {e}")

                    for attempt in range(1, 6):
                        try:
                            logger.info(f"[AutoSeed] 尝试同步开发数据 ({attempt}/5): {seed_path}")
                            # ★ 排除运行时任务/日志表：避免开发机历史转换任务(convert_tasks 等)
                            #   与审计日志污染客户交付库，客户应只拿到干净的模型/配置数据。
                            summary = await migrate_sqlite_to_pg(
                                sqlite_path=seed_path,
                                pg_url=settings.DATABASE_URL,
                                mode="upsert",
                                exclude_tables=[
                                    "convert_tasks", "supersplat_tasks", "opensplat_tasks", "audit_logs",
                                ],
                            )
                            # 写入/更新种子标记，记录已灌入的版本（重启不再重复覆盖）
                            try:
                                async with engine.begin() as conn:
                                    await conn.execute(sa_text(
                                        "INSERT INTO seed_state (id, seed_version, seeded_at) "
                                        "VALUES (1, :v, :t) "
                                        "ON CONFLICT (id) DO UPDATE SET seed_version = :v, seeded_at = :t"
                                    ), {"v": seed_version, "t": datetime.now().isoformat()})
                            except Exception as e:
                                logger.warning(f"[AutoSeed] 写入种子标记失败（不影响数据）: {e}")
                            logger.info(
                                f"[AutoSeed] 完成，共同步 {summary.get('total_rows', 0)} 行，"
                                f"{len([t for t in summary.get('tables', []) if t.get('status') == 'ok'])} 张表成功"
                            )
                            return
                        except Exception as e:
                            logger.warning(f"[AutoSeed] 第 {attempt} 次失败: {e}")
                            await asyncio.sleep(5 * attempt)
                    logger.error("[AutoSeed] 多次重试后仍失败，请手动在后台「数据迁移」页同步")

                asyncio.create_task(_auto_migrate_seed())
                logger.info(f"[AutoSeed] 已安排后台同步任务: {seed_path}")
        elif seed_path:
            logger.info("[AutoSeed] 跳过：当前目标库为 SQLite，无需自动同步")

    # 关闭事件
    @application.on_event("shutdown")
    async def shutdown_event():
        logger.info("Shutting down application")
        # 关闭Redis连接
        redis_manager = get_redis_manager()
        await redis_manager.disconnect()
    
    return application


app = create_application()


if __name__ == "__main__":
    import uvicorn
    uvicorn.run(
        "app.main:app",
        host=settings.HOST,
        port=settings.PORT,
        reload=settings.DEBUG,
        workers=1 if settings.DEBUG else settings.WORKERS
    )
