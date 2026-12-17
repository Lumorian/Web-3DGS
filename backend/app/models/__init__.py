"""Database models

注意：本文件必须显式 import 每一个模型模块，否则该模块里定义的表不会注册到
Base.metadata，导致：
  1) PostgreSQL 启动时不会自动建这些表（schema_sync 也无能为力，除非是 raw-DDL 表）
  2) Alembic / ORM 查询找不到表
新增模型文件后，务必在此处补一行 import —— 这是「ORM 表遗漏」的根因防线。
"""
from app.models.user import User
from app.models.model import Model3D, ModelLike
from app.models.model_asset import ModelAsset
from app.models.quota import UserQuota
from app.models.settings import HomepageSettings, UserSettings, ApiKeyConfig
from app.models.supersplat_task import SuperSplatTask
from app.models.tenant import Tenant, TenantConfig
from app.models.website_template import (
    WebsiteTemplate, NavMenu, TemplateSlot, RegisteredComponent,
    _register_user_relationships,
)
from app.models.page import Page, PageVersion
from app.models.convert_task import ConvertTask
from app.models.render_engine import RenderEngine, RenderStrategy, RenderConfigSnapshot, OfficialRepo, INITIAL_OFFICIAL_REPOS, TenantEnginePolicy
from app.models.audit_log import AuditLog
from app.models.annotation import Annotation
# 以下两个文件曾被遗漏 import，导致 scene_templates / template_versions /
# llm_model_configs 表未注册进 ORM，已在 v0.3 起强制补回
from app.models.template import SceneTemplate, TemplateVersion  # noqa: F401
from app.models.llm_model import LLMModelConfig  # noqa: F401

# 确保 User 模型的反向关系到网站模板系统
_register_user_relationships()
