"""
Web3D Backend - 官网模板系统数据模型
Website Template System models:
  WebsiteTemplate - 页面模板（布局+主题定义）
  NavMenu - 导航菜单项（绑定模板或遗留组件）
  TemplateSlot - 模板组件插槽配置
  RegisteredComponent - 组件注册表（seed only, no CRUD）
"""
from sqlalchemy import Column, String, Integer, Boolean, DateTime, Text, ForeignKey, JSON, text
from sqlalchemy.sql import func
from sqlalchemy.orm import relationship
import uuid

from app.database import Base


class WebsiteTemplate(Base):
    """
    网站模板表
    Stores page layout structure, theme CSS variables, and metadata.
    """
    __tablename__ = "website_templates"

    id = Column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))
    name = Column(String(200), nullable=False, index=True)
    description = Column(Text, nullable=True)
    thumbnail_url = Column(String(500), nullable=True)

    # 模板分类: full_page(整页模板) / section(区块模板) / component(单组件模板)
    category = Column(String(50), nullable=False, default='full_page')

    # 布局类型: single_column / two_columns / sidebar_left / sidebar_right / dashboard / custom
    layout_type = Column(String(50), nullable=False, default='single_column')

    # 状态: draft / published / archived
    status = Column(String(20), nullable=False, default='draft', index=True)

    version = Column(String(20), nullable=False, default='1.0.0')
    is_default = Column(Boolean, nullable=False, default=False)

    # 核心 JSON 配置 =====
    # layout_config: 定义页面区块(section)层级结构，每个区块内通过 slot_key 引用模板插槽
    #   { "sections": [{ "id": "hero", "width": "full", "style": {...}, "children": ["slot:hero-3d"] }] }
    layout_config = Column(JSON, nullable=False, default=dict)

    # ★ 阶段 6（模板绑引擎）：渲染引擎轻量引用 {engine_key, version}
    #   仅存引用，不冗余存完整 NavEngineConfig，避免与 render_engines 表数据不一致（§3.12.5）。
    #   优先级链：菜单 render_engine > 模板 render_engine > 后台全局 stable（resolveViewer 解析）。
    render_engine = Column(JSON, nullable=True, comment='渲染引擎轻量引用 {engine_key, version}')

    # theme_config: CSS 变量和字体定义
    #   { "cssVariables": { "--primary-color": "#667eea" }, "fonts": { "heading": "..." } }
    theme_config = Column(JSON, nullable=True, default=dict)

    # meta_info: 额外扩展信息
    meta_info = Column(JSON, nullable=True, default=dict)

    # 租户关联 / Tenant association (nullable for backward compatibility)
    tenant_id = Column(String(36), ForeignKey("tenants.id"), nullable=True, index=True)

    # 关联
    created_by = Column(String(36), ForeignKey("users.id"), nullable=False)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), onupdate=func.now())

    # 关系
    creator = relationship("User", back_populates="created_website_templates")
    slots = relationship("TemplateSlot", back_populates="template",
                         cascade="all, delete-orphan",
                         order_by="TemplateSlot.sort_order")
    nav_menus = relationship("NavMenu", back_populates="template",
                             foreign_keys="NavMenu.template_id")

    def __repr__(self):
        return f"<WebsiteTemplate(id='{self.id}', name='{self.name}', status='{self.status}')>"


class NavMenu(Base):
    """
    导航菜单表
    Each row maps to a nav bar button or sub-menu item.
    Dual-mode rendering:
      - template_id = NULL AND page_component IS SET  -> render legacy hardcoded page component
      - template_id IS SET                            -> render via TemplateRenderer
    """
    __tablename__ = "nav_menus"

    id = Column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))
    parent_id = Column(String(36), ForeignKey("nav_menus.id"), nullable=True,
                       comment="父菜单ID，支持二级菜单")

    # label: JSON 多语言 {"zh": "画廊", "en": "Gallery"}
    label = Column(JSON, nullable=False)

    # icon: emoji 字符 或 iconify ID，如 "🏭" 或 "mdi:factory"
    icon = Column(String(50), nullable=True)

    route = Column(String(100), nullable=False, unique=True, comment="前端路由路径，如 /admin/models")
    page_title = Column(String(200), nullable=True)

    # ===== 双模渲染关键字段 =====
    # 模板ID（非空时启用模板渲染模式）
    template_id = Column(String(36), ForeignKey("website_templates.id", ondelete="SET NULL"),
                         nullable=True)
    # 遗留组件标识（template_id 为空时生效），映射到 App.tsx 现有页面组件
    page_component = Column(String(100), nullable=True,
                            comment="'home'|'gallery'|'workshop'|'auth'|'upload'|'spark-editor'|'book'|'book-gallery'|'week2-components-test'")

    # ===== 菜单作用域 / 后台动态管控扩展字段（2026-08 新增）=====
    # scope: 区分菜单归属。'website'=官网导航（原用途）；'admin'=后台管理侧边栏
    scope = Column(String(20), nullable=False, default='website', index=True,
                   comment="菜单作用域: website(官网导航) | admin(后台管理) | mobile(手机端App)")
    # menu_type: 0=目录(只分组不跳转) / 1=菜单(可点击页面) / 2=按钮(操作权限，不显示在侧边栏)
    menu_type = Column(Integer, nullable=False, default=1, comment="0=目录 1=菜单 2=按钮")
    # component_key: 映射到前端 componentRegistry 的 key（替代 page_component 的后台用法）
    component_key = Column(String(100), nullable=True, index=True,
                           comment="前端组件注册表 key，如 'ModelList'，用于后台动态路由")
    # perms: 权限标识字符串，如 'model:review'，用于按角色过滤菜单显示
    perms = Column(String(100), nullable=True, comment="权限标识，如 model:review；为空=所有登录用户可见")
    # redirect: 目录类型必填的重定向地址
    redirect = Column(String(200), nullable=True, comment="重定向地址（目录类型常用）")
    # terminal: 终端类型，'web'=PC后台 / 'app'=移动端
    terminal = Column(String(20), nullable=False, default='web', comment="终端: web | app")
    # is_hidden: 是否在侧边栏隐藏（路由仍存在，可直达）
    is_hidden = Column(Boolean, nullable=False, default=False, comment="侧边栏隐藏（路由仍可访问）")
    # always_show: 即使有子菜单也始终展开显示自身
    always_show = Column(Boolean, nullable=False, default=False, comment="始终显示（有子菜单时也显示自身）")
    # keep_alive: 缓存页面（前端路由级缓存）
    keep_alive = Column(Boolean, nullable=False, default=False, comment="缓存页面（keep-alive）")
    # show_badge: 显示红点角标
    show_badge = Column(Boolean, nullable=False, default=False, comment="显示红点角标")
    # route_params: 路由参数 JSON，如 {"id": "123"}
    route_params = Column(JSON, nullable=True, default=dict, comment="路由参数")

    # 租户关联 / Tenant association (nullable for backward compatibility)
    tenant_id = Column(String(36), ForeignKey("tenants.id"), nullable=True, index=True)

    sort_order = Column(Integer, default=0)
    is_visible = Column(Boolean, default=True)
    auth_required = Column(Boolean, default=False)
    config = Column(JSON, nullable=True, default=dict, comment="菜单级覆盖属性")

    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), onupdate=func.now())

    # 关系
    template = relationship("WebsiteTemplate", back_populates="nav_menus",
                            foreign_keys=[template_id])
    children = relationship("NavMenu", backref="parent",
                            remote_side=[id],
                            order_by="NavMenu.sort_order")

    def __repr__(self):
        return f"<NavMenu(id='{self.id}', route='{self.route}')>"


class TemplateSlot(Base):
    """
    模板组件插槽配置表
    Maps a slot_key (e.g. "hero-3d") to a component_type with its configuration.
    Each slot belongs to exactly one template.
    """
    __tablename__ = "template_slots"

    id = Column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))
    template_id = Column(String(36), ForeignKey("website_templates.id", ondelete="CASCADE"),
                         nullable=False, index=True)
    slot_key = Column(String(100), nullable=False, comment='插槽标识，如 "hero-3d", "main-content", "sidebar"')
    component_type = Column(String(100), nullable=False,
                            comment='组件类型标识，如 "hero-3d-carousel", "model-card-grid"')
    sort_order = Column(Integer, default=0)

    # 组件配置 JSON:
    # { "dataSource": { "type": "api", "endpoint": "/api/v1/models/homepage", "params": {} },
    #   "props": { "autoPlay": true, "interval": 15 },
    #   "renderConfig": { "orbit": { "enabled": true } } }
    component_config = Column(JSON, nullable=False, default=dict)

    # 租户关联 / Tenant association (nullable for backward compatibility)
    tenant_id = Column(String(36), ForeignKey("tenants.id"), nullable=True, index=True)

    is_dynamic = Column(
        Boolean,
        server_default=text("false"),
        default=False,
        nullable=True,
        comment="是否允许运行时替换组件类型"
    )
    created_at = Column(DateTime(timezone=True), server_default=func.now())

    # 关系
    template = relationship("WebsiteTemplate", back_populates="slots")

    def __repr__(self):
        return f"<TemplateSlot(template_id='{self.template_id}', slot_key='{self.slot_key}', component='{self.component_type}')>"


class RegisteredComponent(Base):
    """
    组件注册表
    Used ONLY for admin UI to show available components list.
    No CRUD API - seeded once and read-only thereafter.
    The actual component implementation is in frontend code (ComponentRegistry).
    """
    __tablename__ = "registered_components"

    id = Column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))
    component_type = Column(String(100), unique=True, nullable=False, index=True)
    display_name = Column(String(200), nullable=False)
    description = Column(Text, nullable=True)
    icon = Column(String(50), nullable=True)
    category = Column(String(50), nullable=False,
                      comment='layout / content / media / navigation / data')

    # JSON schema for generating edit form in admin UI
    # { "props": [{ "key": "autoPlay", "type": "boolean", "label": "...", "default": true }] }
    prop_schema = Column(JSON, nullable=False, default=dict)

    is_builtin = Column(Boolean, default=True)
    is_active = Column(Boolean, default=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), onupdate=func.now())

    def __repr__(self):
        return f"<RegisteredComponent(type='{self.component_type}', name='{self.display_name}')>"


# ===== 注册 User 模型反向关系 =====
# (在模型导入完成后，动态添加回引关系)
def _register_user_relationships():
    from app.models.user import User
    if not hasattr(User, 'created_website_templates'):
        User.created_website_templates = relationship(
            "WebsiteTemplate", back_populates="creator",
            foreign_keys="WebsiteTemplate.created_by"
        )
