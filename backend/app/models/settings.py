"""
Web3D Backend - 系统设置数据模型
System Settings database models

用于存储全局默认渲染配置、API密钥配置等系统级别设置
"""
from sqlalchemy import Column, String, DateTime, JSON, ForeignKey, UniqueConstraint, func, Boolean, Text, Integer
from sqlalchemy.orm import relationship
from sqlalchemy.sql import func
import uuid

from app.database import Base


class HomepageSettings(Base):
    """
    首页系统设置表
    Stores homepage-level system settings (key-value, single row per key)
    """
    __tablename__ = "homepage_settings"

    # 主键
    id = Column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))

    # 配置键（唯一，如 'render_defaults'）
    key = Column(String(100), unique=True, nullable=False, index=True)

    # 配置值（JSON格式）
    value = Column(JSON, nullable=False)

    # 更新时间
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())

    def __repr__(self):
        return f"<HomepageSettings(key={self.key})>"


class UserSettings(Base):
    """
    用户个性化设置表
    Stores per-user settings (key-value per user, e.g. column layout preferences)
    """
    __tablename__ = "user_settings"

    # 主键
    id = Column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))

    # 用户ID（外键）
    user_id = Column(String(36), ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)

    # 配置键，如 'admin_model_list'（同一用户下唯一）
    key = Column(String(100), nullable=False)

    # 配置值（JSON格式）
    value = Column(JSON, nullable=False)

    # 更新时间
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())

    # 关联用户
    user = relationship("User", backref="settings")

    # 同一用户下 key 唯一
    __table_args__ = (
        UniqueConstraint('user_id', 'key', name='uq_user_settings_key'),
    )

    def __repr__(self):
        return f"<UserSettings(user_id={self.user_id}, key={self.key})>"


class GalleryLayoutSettings(Base):
    """
    画廊布局设置表
    Stores gallery layout configurations (key-value, single row per key)
    """
    __tablename__ = "gallery_layout_settings"

    # 主键
    id = Column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))

    # 配置键（唯一，如 'layout_presets'）
    key = Column(String(100), unique=True, nullable=False, index=True)

    # 配置值（JSON 格式，存储布局配置）
    value = Column(JSON, nullable=False)

    # 是否启用
    is_active = Column(Boolean, nullable=False, default=True)

    # 更新时间
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())

    def __repr__(self):
        return f"<GalleryLayoutSettings(key={self.key})>"


class ApiKeyConfig(Base):
    """
    API 密钥配置表
    Stores API key configurations with masked values for admin UI management.

    密钥存储策略：
    - value 字段存储原始密钥（数据库加密可选）
    - API 返回时自动脱敏（如 AKID***xyz）
    - 前端编辑时，空值表示不修改（保留原值）
    - 运行时读取优先级：数据库 > .env > 默认值
    """
    __tablename__ = "api_key_configs"

    # 主键
    id = Column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))

    # 配置分类（如 'hunyuan3d', 'minio', 'oauth', 'smtp'）
    category = Column(String(50), nullable=False, index=True)

    # 配置键（对应 config.py 或环境变量中的配置项名，如 'HUNYUAN3D_SECRET_ID'）
    config_key = Column(String(100), nullable=False, index=True)

    # 配置值（原始密钥）
    value = Column(Text, nullable=True, default="")

    # 显示标签（前端展示用，如 '腾讯云 SecretId'）
    label = Column(String(200), nullable=False, default="")

    # 配置说明
    description = Column(Text, nullable=True, default="")

    # 排序权重（同分类内排序）
    sort_order = Column(Integer, nullable=False, default=0)

    # 是否启用（禁用后回退到 .env 值）
    is_active = Column(Boolean, nullable=False, default=True)

    # 更新时间
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())

    # 同一分类内 config_key 唯一
    __table_args__ = (
        UniqueConstraint('category', 'config_key', name='uq_api_key_configs_category_key'),
    )

    def __repr__(self):
        return f"<ApiKeyConfig(category={self.category}, key={self.config_key})>"


# 预定义的 API 密钥配置项（系统启动时自动同步到数据库）
# 字段输入类型（驱动前端动态渲染，单一真源）
# - secret：密码型（保存后脱敏展示，支持显隐/复制）
# - bool：开关（存储 '1' / '0'）
# - enum：下拉单选（options 提供候选项）
# - url：URL 输入（端点 / 地址）
# - text：普通文本
API_KEY_DEFINITIONS = [
    # 腾讯混元3D
    {
        "category": "hunyuan3d",
        "config_key": "HUNYUAN3D_SECRET_ID",
        "label": "腾讯云 SecretId",
        "description": "腾讯云 API SecretId，用于混元3D云端生成",
        "input_type": "secret",
        "sort_order": 1,
    },
    {
        "category": "hunyuan3d",
        "config_key": "HUNYUAN3D_SECRET_KEY",
        "label": "腾讯云 SecretKey",
        "description": "腾讯云 API SecretKey，与 SecretId 配对使用",
        "input_type": "secret",
        "sort_order": 2,
    },
    {
        "category": "hunyuan3d",
        "config_key": "HUNYUAN3D_MODE",
        "label": "运行模式",
        "description": "混元3D运行模式：mock（模拟）、cloud（云端）",
        "input_type": "enum",
        "options": [
            {"label": "cloud（真实调用腾讯混元）", "value": "cloud"},
            {"label": "mock（仅返回示例模型，不消耗配额）", "value": "mock"},
        ],
        "sort_order": 3,
    },
    {
        "category": "hunyuan3d",
        "config_key": "HUNYUAN3D_API_VERSION",
        "label": "API 版本",
        "description": "默认 API 版本：rapid（标准版）、pro（专业版）",
        "input_type": "enum",
        "options": [
            {"label": "pro 专业版（多图 / 3.1）", "value": "pro"},
            {"label": "rapid 快速版", "value": "rapid"},
        ],
        "sort_order": 4,
    },
    {
        "category": "hunyuan3d",
        "config_key": "HUNYUAN3D_ENDPOINT",
        "label": "API 站点（国内站 domestic / 国际站 intl）",
        "description": "API 站点：选 intl 走国际站（腾讯混元免费资源包）；选 domestic 走国内站",
        "input_type": "enum",
        "options": [
            {"label": "domestic（国内站）", "value": "domestic"},
            {"label": "intl（国际站 / 免费资源包）", "value": "intl"},
        ],
        "sort_order": 5,
    },
    # 关联生成模型启用开关（列表可编辑）
    {
        "category": "hunyuan3d",
        "config_key": "HUNYUAN3D_MODEL_RAPID_ENABLED",
        "label": "hy-3d-3.0 标准版启用",
        "description": "是否启用 hy-3d-3.0 标准版生成模型",
        "input_type": "bool",
        "sort_order": 6,
    },
    {
        "category": "hunyuan3d",
        "config_key": "HUNYUAN3D_MODEL_PRO_ENABLED",
        "label": "hy-3d-3.1 专业版启用",
        "description": "是否启用 hy-3d-3.1 专业版生成模型",
        "input_type": "bool",
        "sort_order": 7,
    },
    {
        "category": "hunyuan3d",
        "config_key": "HUNYUAN3D_MODEL_EXPRESS_ENABLED",
        "label": "HY-3D-Express 极速版启用",
        "description": "是否启用 HY-3D-Express 极速版生成模型",
        "input_type": "bool",
        "sort_order": 8,
    },
    # 阿里百炼 + DeepSeek（AI LLM 参数顾问）
    {
        "category": "ai_llm",
        "config_key": "AI_LLM_ENABLED",
        "label": "AI LLM 参数顾问开关",
        "description": "启用后 AI 智能层可调用大模型做参数调优（规则策略始终兜底）",
        "input_type": "bool",
        "sort_order": 1,
    },
    {
        "category": "ai_llm",
        "config_key": "AI_LLM_PROVIDER",
        "label": "默认供应商",
        "description": "默认主供应商：aliyun（阿里百炼）或 deepseek",
        "input_type": "enum",
        "options": [
            {"label": "aliyun（阿里百炼）", "value": "aliyun"},
            {"label": "deepseek", "value": "deepseek"},
        ],
        "sort_order": 2,
    },
    {
        "category": "ai_llm",
        "config_key": "AI_ALIYUN_API_KEY",
        "label": "阿里百炼 API Key",
        "description": "阿里云百炼专属业务空间 API Key（免费额度每日刷新，额度耗尽需充值或改用付费 key）",
        "input_type": "secret",
        "sort_order": 3,
    },
    {
        "category": "ai_llm",
        "config_key": "AI_ALIYUN_BASE_URL",
        "label": "阿里百炼端点",
        "description": "OpenAI 兼容端点，默认 https://dashscope.aliyuncs.com/compatible-mode/v1",
        "input_type": "url",
        "sort_order": 4,
    },
    {
        "category": "ai_llm",
        "config_key": "AI_ALIYUN_MODEL",
        "label": "阿里模型",
        "description": "默认 qwen-plus（如 qwen-max / qwen-turbo / deepseek-v3 等）",
        "input_type": "text",
        "sort_order": 5,
    },
    {
        "category": "ai_llm",
        "config_key": "AI_DEEPSEEK_API_KEY",
        "label": "DeepSeek API Key",
        "description": "DeepSeek 官方或百炼空间的 key（免费额度每日刷新，额度耗尽需充值）",
        "input_type": "secret",
        "sort_order": 6,
    },
    {
        "category": "ai_llm",
        "config_key": "AI_DEEPSEEK_BASE_URL",
        "label": "DeepSeek 端点",
        "description": "OpenAI 兼容端点，默认 https://api.deepseek.com/v1",
        "input_type": "url",
        "sort_order": 7,
    },
    {
        "category": "ai_llm",
        "config_key": "AI_DEEPSEEK_MODEL",
        "label": "DeepSeek 模型",
        "description": "默认 deepseek-chat（或 deepseek-v3 / deepseek-reasoner）",
        "input_type": "text",
        "sort_order": 8,
    },
]
