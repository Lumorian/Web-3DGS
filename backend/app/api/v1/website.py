"""
Web3D Backend - 官网模板系统 API 路由
Website Template System API endpoints:
  /api/v1/nav-menus           - 导航菜单 CRUD
  /api/v1/website-templates   - 模板 CRUD + 插槽管理
  /api/v1/components          - 注册组件列表（只读）
"""
from fastapi import APIRouter, Depends, HTTPException, Query, status, Request, Response
from sqlalchemy import select, func, delete as sa_delete
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload
from typing import Optional, List
import math
import uuid
from datetime import datetime

from app.database import get_db
from app.models.user import User
from app.models.tenant import Tenant, TenantConfig
from app.models.website_template import (
    WebsiteTemplate,
    NavMenu,
    TemplateSlot,
    RegisteredComponent,
    _register_user_relationships,
)
from app.schemas.website_template import (
    NavMenuCreate,
    NavMenuUpdate,
    NavMenuResponse,
    NavMenuListResponse,
    NavMenuFlatResponse,
    NavMenuFlatListResponse,
    NavMenuBatchSortRequest,
    TemplateCreate,
    TemplateUpdate,
    TemplateResponse,
    TemplateListResponse,
    TemplatePublishRequest,
    SlotCreate,
    SlotUpdate,
    SlotResponse,
    SlotBatchUpdateRequest,
    ComponentResponse,
    ComponentListResponse,
    ComponentCreate,
    ComponentUpdate,
)
from app.dependencies import get_current_user, get_optional_current_user, require_role
from app.config import settings
from loguru import logger

# 确保 User 反向关系已注册
_register_user_relationships()

router = APIRouter()

# ===================================================================
#  NavMenu - 导航菜单 CRUD
# ===================================================================

nav_router = APIRouter(prefix="/nav-menus", tags=["导航菜单"])


@nav_router.get("", response_model=NavMenuListResponse)
async def list_nav_menus(
    response: Response,
    db: AsyncSession = Depends(get_db),
    current_user: Optional[User] = Depends(get_optional_current_user),
    scope: Optional[str] = Query(None, description="菜单作用域: website | admin | mobile"),
    include_hidden: bool = Query(False, description="是否包含隐藏菜单"),
):
    """获取导航菜单（树形结构）前台无需认证，后台管理需要认证
    ★ 强制 no-store：菜单是动态数据（管理后台增删改频繁），
      绝不允许浏览器/中间层缓存，否则会出现「改了数据库但侧边栏还是旧的」的诡异问题。
    """
    # FastAPI 自动注入 Response 对象，设置禁止缓存头
    response.headers["Cache-Control"] = "no-store, no-cache, must-revalidate"
    response.headers["Pragma"] = "no-cache"
    response.headers["Expires"] = "0"
    try:
        root_stmt = select(NavMenu).where(NavMenu.parent_id.is_(None))
        if scope:
            root_stmt = root_stmt.where(NavMenu.scope == scope)
        if not include_hidden:
            root_stmt = root_stmt.where(NavMenu.is_visible == True)
        root_stmt = root_stmt.order_by(NavMenu.sort_order)
        root_result = await db.execute(root_stmt)
        root_menus = root_result.scalars().all()
        logger.info(f"[nav-menus] scope={scope} include_hidden={include_hidden} root_menus={len(root_menus)}")

        def _orm_to_dict(menu: NavMenu) -> dict:
            """将 NavMenu ORM 对象转为普通 dict（仅列字段，不含关系）。
            避免 Pydantic from_attributes 触发 ORM children 关系懒加载异常。"""
            d = {}
            for c in NavMenu.__table__.columns:
                val = getattr(menu, c.key)
                # datetime → ISO 字符串（JSON 可序列化）
                if isinstance(val, datetime):
                    val = val.isoformat()
                d[c.key] = val
            return d

        async def build_tree(menu: NavMenu) -> dict:
            data = _orm_to_dict(menu)
            child_result = await db.execute(
                select(NavMenu).where(NavMenu.parent_id == menu.id).order_by(NavMenu.sort_order)
            )
            children = child_result.scalars().all()
            if children:
                data['children'] = [await build_tree(c) for c in children]
            return data

        result = []
        for m in root_menus:
            result.append(await build_tree(m))

        total_result = await db.execute(select(func.count()).select_from(NavMenu))
        total = total_result.scalar()

        return NavMenuListResponse(data=result, total=total)
    except Exception as e:
        import traceback
        logger.error(f"Failed to list nav menus: {str(e)}\n{traceback.format_exc()}")
        raise HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                            detail=f"Failed to list nav menus: {str(e)}")


@nav_router.get("/flat", response_model=NavMenuFlatListResponse)
async def list_nav_menus_flat(
    db: AsyncSession = Depends(get_db),
    scope: Optional[str] = Query(None, description="菜单作用域: website | admin | mobile"),
    include_hidden: bool = Query(False),
):
    """获取导航菜单（平铺列表，供 admin 表格使用）
    ★ 关键(2026-08-05)：使用 NavMenuFlatResponse（无 children 字段）避免 Pydantic
      报 "children Input should be a valid list" 错误。树状结构请用 GET / 。
    """
    try:
        stmt = select(NavMenu).order_by(NavMenu.parent_id.asc(), NavMenu.sort_order.asc())
        if scope:
            stmt = stmt.where(NavMenu.scope == scope)
        if not include_hidden:
            stmt = stmt.where(NavMenu.is_visible == True)
        result = await db.execute(stmt)
        menus = result.scalars().all()
        total = len(menus)
        # ★ 直接用 NavMenuFlatResponse 校验（无 children 字段），ORM model_validate 自动映射字段
        flat_data = [NavMenuFlatResponse.model_validate(m) for m in menus]
        return NavMenuFlatListResponse(data=flat_data, total=total)
    except Exception as e:
        logger.error(f"Failed to list nav menus flat: {str(e)}")
        raise HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                            detail=f"Failed to list nav menus: {str(e)}")


@nav_router.get("/{menu_id}", response_model=NavMenuResponse)
async def get_nav_menu(menu_id: str, db: AsyncSession = Depends(get_db)):
    """获取单个导航菜单"""
    result = await db.execute(select(NavMenu).where(NavMenu.id == menu_id))
    menu = result.scalar_one_or_none()
    if not menu:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Nav menu not found")
    return NavMenuResponse.model_validate(menu)


@nav_router.post("", response_model=NavMenuFlatResponse, status_code=status.HTTP_201_CREATED)
async def create_nav_menu(
    menu_data: NavMenuCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_role("admin", "editor")),
):
    """创建导航菜单项（管理员/编辑）"""
    try:
        # ★ 路由标准化：去首尾空格 + 统一小写（SQLite unique 对大小写不敏感）
        route_normalized = menu_data.route.strip().lower()
        result = await db.execute(
            select(NavMenu).where(func.lower(NavMenu.route) == route_normalized)
        )
        existing = result.scalar_one_or_none()
        if existing:
            raise HTTPException(status_code=status.HTTP_409_CONFLICT,
                                detail=f"Route '{menu_data.route}' already exists (conflicts with existing: '{existing.route}')")

        # ★ 租户继承（2026-08-19 修复）：不设置 tenant_id 会导致新建菜单
        #   被 tenant_filter.py 的 do_orm_execute 自动过滤掉（表现为「侧边栏不显示」）
        #   优先级：父级菜单租户 > 当前用户租户 > None
        tenant_id: Optional[str] = None
        if menu_data.parent_id:
            parent_result = await db.execute(
                select(NavMenu).where(NavMenu.id == menu_data.parent_id)
            )
            parent_menu = parent_result.scalar_one_or_none()
            if parent_menu and parent_menu.tenant_id:
                tenant_id = parent_menu.tenant_id
        if tenant_id is None:
            tenant_id = getattr(current_user, "tenant_id", None)

        # ★ SQLAlchemy JSON 列直接接收 dict/list；手动 json.dumps 会导致
        # SQLite 下双重序列化，进而引发 refresh 失败/读取解析异常。
        menu = NavMenu(
            id=str(uuid.uuid4()),
            tenant_id=tenant_id,
            parent_id=menu_data.parent_id,
            label=menu_data.label,
            icon=menu_data.icon,
            route=route_normalized,  # ★ 存储标准化后的路由
            page_title=menu_data.page_title,
            template_id=menu_data.template_id,
            page_component=menu_data.page_component,
            # 后台动态管控扩展字段
            scope=menu_data.scope,
            menu_type=menu_data.menu_type,
            component_key=menu_data.component_key,
            perms=menu_data.perms,
            redirect=menu_data.redirect,
            terminal=menu_data.terminal,
            is_hidden=menu_data.is_hidden,
            always_show=menu_data.always_show,
            keep_alive=menu_data.keep_alive,
            show_badge=menu_data.show_badge,
            route_params=menu_data.route_params or {},
            sort_order=menu_data.sort_order,
            is_visible=menu_data.is_visible,
            auth_required=menu_data.auth_required,
            config=menu_data.config or {},
        )
        db.add(menu)
        await db.commit()
        # ★ 不调用 db.refresh：asyncio + aiosqlite 下 refresh JSON 列偶发
        # "Could not refresh instance" 异常（SQLAlchemy 已知问题），
        # 直接以内存对象构造响应即可，默认值由响应序列化兜底。
        logger.info(f"NavMenu created: {menu.id} by {current_user.username}")
        # ★ 用 Flat 响应：NavMenuResponse 含 children (relationship)，
        # 在 async session 外 model_validate 会触发懒加载 -> MissingGreenlet 500。
        # Flat 响应不含 children，且前端只关心 success，无需树结构。
        return NavMenuFlatResponse.model_validate(menu)
    except HTTPException:
        raise
    except Exception as e:
        await db.rollback()
        logger.error(f"Failed to create nav menu: {str(e)}")
        raise HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                            detail=f"Failed to create nav menu: {str(e)}")


@nav_router.put("/{menu_id}", response_model=NavMenuFlatResponse)
async def update_nav_menu(
    menu_id: str,
    menu_data: NavMenuUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_role("admin", "editor")),
):
    """更新导航菜单项"""
    try:
        result = await db.execute(select(NavMenu).where(NavMenu.id == menu_id))
        menu = result.scalar_one_or_none()
        if not menu:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Nav menu not found")

        update_data = menu_data.model_dump(exclude_unset=True)

        # ★ 父级合法性校验：防止循环引用（父级不能是自己或自己的子孙）+ 跨 scope 关联
        if 'parent_id' in update_data:
            new_parent = update_data['parent_id']
            if new_parent:
                if new_parent == menu_id:
                    raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST,
                                        detail="父级菜单不能是自身")
                # 收集当前菜单的所有子孙 id
                desc_result = await db.execute(select(NavMenu.parent_id, NavMenu.id))
                all_menus = desc_result.all()
                children_map: dict = {}
                for pid, mid in all_menus:
                    children_map.setdefault(pid, []).append(mid)
                # BFS 收集子孙
                descendants: set = set()
                queue = [menu_id]
                while queue:
                    cur = queue.pop()
                    for child in children_map.get(cur, []):
                        if child not in descendants:
                            descendants.add(child)
                            queue.append(child)
                if new_parent in descendants:
                    raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST,
                                        detail="父级菜单不能是自身的子菜单（会导致循环引用）")
                # 跨 scope 校验
                parent_result = await db.execute(select(NavMenu).where(NavMenu.id == new_parent))
                parent_menu = parent_result.scalar_one_or_none()
                if not parent_menu:
                    raise HTTPException(status_code=status.HTTP_404_NOT_FOUND,
                                        detail="父级菜单不存在")
                if parent_menu.scope != menu.scope:
                    raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST,
                                        detail="不能将菜单关联到不同作用域（scope）的父级下")

        if 'route' in update_data and update_data['route'] != menu.route:
            route_normalized = update_data['route'].strip().lower()
            route_result = await db.execute(
                select(NavMenu).where(func.lower(NavMenu.route) == route_normalized)
            )
            existing = route_result.scalar_one_or_none()
            if existing and existing.id != menu_id:
                raise HTTPException(status_code=status.HTTP_409_CONFLICT,
                                    detail=f"Route '{update_data['route']}' already exists")
            update_data['route'] = route_normalized

        # ★ SQLAlchemy JSON 列直接接收 dict/list；不要手动 json.dumps，否则
        # SQLite 下会出现双重序列化，导致读取时解析失败。
        for json_field in ('label', 'config', 'route_params'):
            if json_field in update_data and update_data[json_field] is None:
                update_data[json_field] = None

        for field, value in update_data.items():
            setattr(menu, field, value)

        await db.commit()
        # ★ 2026-08-19 修复：显式 refresh `updated_at`，避免 Pydantic 序列化时触发懒加载
        # （commit 后 session 状态变化，访问 onupdate 列会触发 MissingGreenlet 错误 → 500）
        try:
            await db.refresh(menu, attribute_names=['updated_at'])
        except Exception:
            # refresh 失败不应阻断返回；updated_at 兜底用 datetime.now()
            menu.updated_at = datetime.utcnow()
        logger.info(f"NavMenu updated: {menu_id} by {current_user.username}")
        # ★ 2026-08-11 修复：用 FlatResponse 避免访问 children relationship 触发 lazy load（async 上下文崩溃）
        return NavMenuFlatResponse.model_validate(menu)
    except HTTPException:
        raise
    except Exception as e:
        await db.rollback()
        # ★ 2026-08-11 修复：str(e) 含 {} 会导致 f-string 二次解析崩溃，改用 % 格式化
        logger.error("Failed to update nav menu: %s", str(e), exc_info=True)
        raise HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                            detail="Failed to update nav menu: " + str(e))


@nav_router.delete("/{menu_id}")
async def delete_nav_menu(
    menu_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_role("admin", "editor")),
):
    """删除导航菜单项（同时删除子菜单）"""
    try:
        result = await db.execute(select(NavMenu).where(NavMenu.id == menu_id))
        menu = result.scalar_one_or_none()
        if not menu:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Nav menu not found")

        await db.execute(sa_delete(NavMenu).where(NavMenu.parent_id == menu_id))
        await db.delete(menu)
        await db.commit()
        logger.info(f"NavMenu deleted: {menu_id} by {current_user.username}")
        return {"message": "Nav menu deleted successfully"}
    except HTTPException:
        raise
    except Exception as e:
        await db.rollback()
        logger.error(f"Failed to delete nav menu: {str(e)}")
        raise HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                            detail=f"Failed to delete nav menu: {str(e)}")


@nav_router.post("/batch-sort")
async def batch_sort_nav_menus(
    sort_data: NavMenuBatchSortRequest,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_role("admin", "editor")),
):
    """批量更新导航菜单排序"""
    try:
        for item in sort_data.items:
            result = await db.execute(select(NavMenu).where(NavMenu.id == item.id))
            menu = result.scalar_one_or_none()
            if menu:
                menu.sort_order = item.sort_order
                if item.parent_id is not None:
                    menu.parent_id = item.parent_id
        await db.commit()
        logger.info(f"NavMenu batch sorted by {current_user.username}")
        return {"message": f"Successfully sorted {len(sort_data.items)} menus"}
    except Exception as e:
        await db.rollback()
        logger.error(f"Failed to batch sort nav menus: {str(e)}")
        raise HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                            detail=f"Failed to batch sort: {str(e)}")


# ===================================================================
#  WebsiteTemplate - 模板 CRUD
# ===================================================================

template_router = APIRouter(prefix="/website-templates", tags=["网站模板"])


@template_router.get("", response_model=TemplateListResponse)
async def list_templates(
    db: AsyncSession = Depends(get_db),
    current_user: Optional[User] = Depends(get_current_user),
    page: int = Query(1, ge=1),
    page_size: int = Query(10, ge=1, le=100),
    name: Optional[str] = None,
    category: Optional[str] = None,
    status_filter: Optional[str] = Query(None, alias="status"),
    layout_type: Optional[str] = None,
):
    """获取模板列表（分页+筛选）
    ★ 使用 _orm_to_dict 手动序列化 ORM 对象，避免 Pydantic model_validate 触发
      creator/slots/nav_menus 等关系的懒加载异常（MissingGreenlet → 500）。
    """
    def _template_to_dict(t) -> dict:
        """将 WebsiteTemplate ORM 对象转为普通 dict（仅列字段，不含关系）。"""
        d = {}
        for c in WebsiteTemplate.__table__.columns:
            val = getattr(t, c.key, None)
            if isinstance(val, datetime):
                val = val.isoformat()
            d[c.key] = val
        # slots 在列表接口中不加载（避免 N+1 查询），设为空列表
        d['slots'] = []
        return d

    try:
        conditions = []
        if name:
            conditions.append(WebsiteTemplate.name.ilike(f"%{name}%"))
        if category:
            conditions.append(WebsiteTemplate.category == category)
        if status_filter:
            conditions.append(WebsiteTemplate.status == status_filter)
        if layout_type:
            conditions.append(WebsiteTemplate.layout_type == layout_type)

        # 非管理员只能看到已发布
        if current_user and current_user.role not in ["admin", "editor"]:
            conditions.append(WebsiteTemplate.status == "published")

        count_result = await db.execute(
            select(func.count()).select_from(WebsiteTemplate).where(*conditions)
        )
        total = count_result.scalar()

        offset = (page - 1) * page_size
        stmt = select(WebsiteTemplate).where(*conditions).order_by(WebsiteTemplate.updated_at.desc()).offset(offset).limit(page_size)
        result = await db.execute(stmt)
        templates = result.scalars().all()
        total_pages = math.ceil(total / page_size) if total > 0 else 0

        # 使用手动序列化避免关系懒加载
        return TemplateListResponse(
            data=[_template_to_dict(t) for t in templates],
            total=total,
            page=page,
            page_size=page_size,
            total_pages=total_pages,
        )
    except Exception as e:
        logger.error(f"Failed to list website templates: {str(e)}")
        raise HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                            detail=f"Failed to list templates: {str(e)}")


@template_router.get("/{template_id}", response_model=TemplateResponse)
async def get_template(template_id: str, db: AsyncSession = Depends(get_db)):
    """获取模板详情（含插槽列表）"""
    try:
        result = await db.execute(select(WebsiteTemplate).options(selectinload(WebsiteTemplate.slots)).where(WebsiteTemplate.id == template_id))
        template = result.scalar_one_or_none()
        if not template:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Template not found")
        # 手动序列化避免关系懒加载
        d = {}
        for c in WebsiteTemplate.__table__.columns:
            val = getattr(template, c.key, None)
            if isinstance(val, datetime):
                val = val.isoformat()
            d[c.key] = val
        d['slots'] = [SlotResponse.model_validate(s) for s in template.slots] if template.slots else []
        return TemplateResponse(**d)
    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"Failed to get template: {str(e)}")
        raise HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                            detail=f"Failed to get template: {str(e)}")


@template_router.post("", response_model=TemplateResponse, status_code=status.HTTP_201_CREATED)
async def create_template(
    template_data: TemplateCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_role("admin", "editor")),
):
    """创建新模板"""
    try:
        template = WebsiteTemplate(
            id=str(uuid.uuid4()),
            name=template_data.name,
            description=template_data.description,
            thumbnail_url=template_data.thumbnail_url,
            category=template_data.category,
            layout_type=template_data.layout_type,
            status="draft",
            is_default=template_data.is_default,
            layout_config=template_data.layout_config,
            theme_config=template_data.theme_config,
            meta_info=template_data.meta_info,
            created_by=current_user.id,
        )
        db.add(template)
        await db.commit()
        await db.refresh(template)
        logger.info(f"WebsiteTemplate created: {template.id} by {current_user.username}")
        # 手动序列化
        d = {}
        for c in WebsiteTemplate.__table__.columns:
            val = getattr(template, c.key, None)
            if isinstance(val, datetime):
                val = val.isoformat()
            d[c.key] = val
        d['slots'] = []
        return TemplateResponse(**d)
    except Exception as e:
        await db.rollback()
        logger.error(f"Failed to create template: {str(e)}")
        raise HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                            detail=f"Failed to create template: {str(e)}")


@template_router.put("/{template_id}", response_model=TemplateResponse)
async def update_template(
    template_id: str,
    template_data: TemplateUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_role("admin", "editor")),
):
    """更新模板"""
    try:
        result = await db.execute(select(WebsiteTemplate).options(selectinload(WebsiteTemplate.slots)).where(WebsiteTemplate.id == template_id))
        template = result.scalar_one_or_none()
        if not template:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Template not found")

        update_data = template_data.dict(exclude_unset=True)
        for field, value in update_data.items():
            setattr(template, field, value)

        await db.commit()
        await db.refresh(template)
        logger.info(f"WebsiteTemplate updated: {template_id} by {current_user.username}")
        # 手动序列化
        d = {}
        for c in WebsiteTemplate.__table__.columns:
            val = getattr(template, c.key, None)
            if isinstance(val, datetime):
                val = val.isoformat()
            d[c.key] = val
        d['slots'] = [SlotResponse.model_validate(s) for s in template.slots] if template.slots else []
        return TemplateResponse(**d)
    except HTTPException:
        raise
    except Exception as e:
        await db.rollback()
        logger.error(f"Failed to update template: {str(e)}")
        raise HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                            detail=f"Failed to update template: {str(e)}")


@template_router.delete("/{template_id}")
async def delete_template(
    template_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_role("admin", "editor")),
):
    """删除模板（级联删除插槽）"""
    try:
        result = await db.execute(select(WebsiteTemplate).where(WebsiteTemplate.id == template_id))
        template = result.scalar_one_or_none()
        if not template:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Template not found")

        # 清空引用此模板的导航菜单
        nav_result = await db.execute(select(NavMenu).where(NavMenu.template_id == template_id))
        for nav in nav_result.scalars().all():
            nav.template_id = None

        await db.delete(template)
        await db.commit()
        logger.info(f"WebsiteTemplate deleted: {template_id} by {current_user.username}")
        return {"message": "Template deleted successfully"}
    except HTTPException:
        raise
    except Exception as e:
        await db.rollback()
        logger.error(f"Failed to delete template: {str(e)}")
        raise HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                            detail=f"Failed to delete template: {str(e)}")


@template_router.post("/{template_id}/publish", response_model=TemplateResponse)
async def publish_template(
    template_id: str,
    publish_data: Optional[TemplatePublishRequest] = None,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_role("admin", "editor")),
):
    """发布模板（状态 draft->published，可选更新版本号）"""
    try:
        result = await db.execute(select(WebsiteTemplate).options(selectinload(WebsiteTemplate.slots)).where(WebsiteTemplate.id == template_id))
        template = result.scalar_one_or_none()
        if not template:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Template not found")

        template.status = "published"
        if publish_data and publish_data.version:
            template.version = publish_data.version

        await db.commit()
        await db.refresh(template)
        logger.info(f"WebsiteTemplate published: {template_id} by {current_user.username}")
        # 手动序列化
        d = {}
        for c in WebsiteTemplate.__table__.columns:
            val = getattr(template, c.key, None)
            if isinstance(val, datetime):
                val = val.isoformat()
            d[c.key] = val
        d['slots'] = [SlotResponse.model_validate(s) for s in template.slots] if template.slots else []
        return TemplateResponse(**d)
    except HTTPException:
        raise
    except Exception as e:
        await db.rollback()
        logger.error(f"Failed to publish template: {str(e)}")
        raise HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                            detail=f"Failed to publish template: {str(e)}")


# ===================================================================
#  TemplateSlot - 插槽管理 (sub-resource of templates)
# ===================================================================

@template_router.get("/{template_id}/slots", response_model=List[SlotResponse])
async def list_template_slots(template_id: str, db: AsyncSession = Depends(get_db)):
    """获取模板的所有插槽"""
    tmpl_result = await db.execute(select(WebsiteTemplate).where(WebsiteTemplate.id == template_id))
    template = tmpl_result.scalar_one_or_none()
    if not template:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Template not found")

    slots_result = await db.execute(
        select(TemplateSlot).where(TemplateSlot.template_id == template_id).order_by(TemplateSlot.sort_order)
    )
    slots = slots_result.scalars().all()
    return [SlotResponse.model_validate(s) for s in slots]


@template_router.post("/{template_id}/slots", response_model=SlotResponse, status_code=status.HTTP_201_CREATED)
async def create_template_slot(
    template_id: str,
    slot_data: SlotCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_role("admin", "editor")),
):
    """为模板添加插槽"""
    try:
        tmpl_result = await db.execute(select(WebsiteTemplate).where(WebsiteTemplate.id == template_id))
        template = tmpl_result.scalar_one_or_none()
        if not template:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Template not found")

        # 检查 slot_key 同模板内唯一性
        existing_result = await db.execute(
            select(TemplateSlot).where(
                TemplateSlot.template_id == template_id,
                TemplateSlot.slot_key == slot_data.slot_key,
            )
        )
        existing = existing_result.scalar_one_or_none()
        if existing:
            raise HTTPException(status_code=status.HTTP_409_CONFLICT,
                                detail=f"Slot key '{slot_data.slot_key}' already exists in this template")

        slot = TemplateSlot(
            id=str(uuid.uuid4()),
            template_id=template_id,
            slot_key=slot_data.slot_key,
            component_type=slot_data.component_type,
            sort_order=slot_data.sort_order,
            component_config=slot_data.component_config,
            is_dynamic=slot_data.is_dynamic,
        )
        db.add(slot)
        await db.commit()
        await db.refresh(slot)
        return SlotResponse.model_validate(slot)
    except HTTPException:
        raise
    except Exception as e:
        await db.rollback()
        logger.error(f"Failed to create slot: {str(e)}")
        raise HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                            detail=f"Failed to create slot: {str(e)}")


@template_router.put("/{template_id}/slots/{slot_id}", response_model=SlotResponse)
async def update_template_slot(
    template_id: str,
    slot_id: str,
    slot_data: SlotUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_role("admin", "editor")),
):
    """更新模板插槽"""
    try:
        slot_result = await db.execute(
            select(TemplateSlot).where(
                TemplateSlot.id == slot_id,
                TemplateSlot.template_id == template_id,
            )
        )
        slot = slot_result.scalar_one_or_none()
        if not slot:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Slot not found")

        update_data = slot_data.dict(exclude_unset=True)
        for field, value in update_data.items():
            setattr(slot, field, value)

        await db.commit()
        await db.refresh(slot)
        return SlotResponse.model_validate(slot)
    except HTTPException:
        raise
    except Exception as e:
        await db.rollback()
        logger.error(f"Failed to update slot: {str(e)}")
        raise HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                            detail=f"Failed to update slot: {str(e)}")


@template_router.delete("/{template_id}/slots/{slot_id}")
async def delete_template_slot(
    template_id: str,
    slot_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_role("admin", "editor")),
):
    """删除模板插槽"""
    try:
        slot_result = await db.execute(
            select(TemplateSlot).where(
                TemplateSlot.id == slot_id,
                TemplateSlot.template_id == template_id,
            )
        )
        slot = slot_result.scalar_one_or_none()
        if not slot:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Slot not found")

        await db.delete(slot)
        await db.commit()
        return {"message": "Slot deleted successfully"}
    except HTTPException:
        raise
    except Exception as e:
        await db.rollback()
        logger.error(f"Failed to delete slot: {str(e)}")
        raise HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                            detail=f"Failed to delete slot: {str(e)}")


@template_router.post("/{template_id}/slots/batch", response_model=List[SlotResponse])
async def batch_update_template_slots(
    template_id: str,
    batch_data: SlotBatchUpdateRequest,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_role("admin", "editor")),
):
    """批量替换模板的全部插槽（先删后建）"""
    try:
        tmpl_result = await db.execute(select(WebsiteTemplate).where(WebsiteTemplate.id == template_id))
        template = tmpl_result.scalar_one_or_none()
        if not template:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Template not found")

        # 删除现有插槽
        existing_result = await db.execute(
            select(TemplateSlot).where(TemplateSlot.template_id == template_id)
        )
        for existing_slot in existing_result.scalars().all():
            await db.delete(existing_slot)

        # 批量创建新插槽
        created = []
        for item in batch_data.slots:
            slot = TemplateSlot(
                id=str(uuid.uuid4()),
                template_id=template_id,
                slot_key=item.slot_key,
                component_type=item.component_type,
                sort_order=item.sort_order,
                component_config=item.component_config,
                is_dynamic=item.is_dynamic,
            )
            db.add(slot)
            created.append(slot)

        await db.commit()
        for s in created:
            await db.refresh(s)
        return [SlotResponse.model_validate(s) for s in created]
    except HTTPException:
        raise
    except Exception as e:
        await db.rollback()
        logger.error(f"Failed to batch update slots: {str(e)}")
        raise HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                            detail=f"Failed to batch update slots: {str(e)}")


# ===================================================================
#  RegisteredComponent - 组件注册表（只读列表）
# ===================================================================

component_router = APIRouter(prefix="/components", tags=["注册组件"])


@component_router.get("", response_model=ComponentListResponse)
async def list_components(
    db: AsyncSession = Depends(get_db),
    category: Optional[str] = None,
    is_active: Optional[bool] = None,
):
    """获取注册组件列表（只读，供 admin 组件面板使用）"""
    try:
        conditions = []
        if category:
            conditions.append(RegisteredComponent.category == category)
        if is_active is not None:
            conditions.append(RegisteredComponent.is_active == is_active)

        stmt = select(RegisteredComponent).where(*conditions).order_by(RegisteredComponent.category, RegisteredComponent.component_type)
        result = await db.execute(stmt)
        components = result.scalars().all()
        return ComponentListResponse(
            data=[ComponentResponse.model_validate(c) for c in components],
            total=len(components),
        )
    except Exception as e:
        logger.error(f"Failed to list components: {str(e)}")
        raise HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                            detail=f"Failed to list components: {str(e)}")


@component_router.post("", response_model=ComponentResponse)
async def create_component(
    payload: ComponentCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_role("admin")),
):
    """创建新的注册组件（后台动态扩展组件库）"""
    try:
        # 检查 component_type 是否已存在
        existing = await db.execute(
            select(RegisteredComponent).where(RegisteredComponent.component_type == payload.component_type)
        )
        if existing.scalar_one_or_none():
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=f"组件类型 '{payload.component_type}' 已存在",
            )

        component = RegisteredComponent(
            id=str(uuid.uuid4()),
            component_type=payload.component_type,
            display_name=payload.display_name,
            description=payload.description,
            icon=payload.icon,
            category=payload.category,
            prop_schema=payload.prop_schema,
            is_builtin=False,
            is_active=payload.is_active,
        )
        db.add(component)
        await db.commit()
        await db.refresh(component)
        return ComponentResponse.model_validate(component)
    except HTTPException:
        raise
    except Exception as e:
        await db.rollback()
        logger.error(f"Failed to create component: {str(e)}")
        raise HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                            detail=f"Failed to create component: {str(e)}")


@component_router.put("/{component_id}", response_model=ComponentResponse)
async def update_component(
    component_id: str,
    payload: ComponentUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_role("admin")),
):
    """更新注册组件元信息（内置组件只允许改 is_active，避免破坏系统组件）"""
    try:
        result = await db.execute(
            select(RegisteredComponent).where(RegisteredComponent.id == component_id)
        )
        component = result.scalar_one_or_none()
        if not component:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND,
                                detail="Component not found")

        update_dict = payload.model_dump(exclude_unset=True)
        # 内置组件禁止修改元信息，仅允许开关激活状态
        if component.is_builtin:
            allowed = {k: v for k, v in update_dict.items() if k == "is_active"}
            if not allowed:
                raise HTTPException(
                    status_code=status.HTTP_403_FORBIDDEN,
                    detail="内置组件仅允许修改激活状态",
                )
            update_dict = allowed

        for key, value in update_dict.items():
            setattr(component, key, value)

        await db.commit()
        await db.refresh(component)
        return ComponentResponse.model_validate(component)
    except HTTPException:
        raise
    except Exception as e:
        await db.rollback()
        logger.error(f"Failed to update component: {str(e)}")
        raise HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                            detail=f"Failed to update component: {str(e)}")


@component_router.delete("/{component_id}")
async def delete_component(
    component_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_role("admin")),
):
    """删除注册组件（仅允许删除非内置组件）"""
    try:
        result = await db.execute(
            select(RegisteredComponent).where(RegisteredComponent.id == component_id)
        )
        component = result.scalar_one_or_none()
        if not component:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND,
                                detail="Component not found")
        if component.is_builtin:
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN,
                                detail="内置组件不允许删除")

        await db.delete(component)
        await db.commit()
        return {"message": "组件已删除"}
    except HTTPException:
        raise
    except Exception as e:
        await db.rollback()
        logger.error(f"Failed to delete component: {str(e)}")
        raise HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                            detail=f"Failed to delete component: {str(e)}")


# ===================================================================
#  Public - 公开接口（无需认证）
# ===================================================================

public_router = APIRouter(prefix="/public", tags=["公开接口"])


@public_router.get("/tenant-config")
async def get_public_tenant_config(
    request: Request,
    db: AsyncSession = Depends(get_db),
):
    """
    公开租户配置端点（无需认证）
    根据请求域名返回租户公开配置（主题/SEO/logo等）
    """
    tenant_id = getattr(request.state, "tenant_id", None)

    # 构造查询：如果请求携带 tenant_id 则精确匹配；否则 fallback 到第一个 active tenant
    query = select(Tenant, TenantConfig).outerjoin(
        TenantConfig, Tenant.id == TenantConfig.tenant_id
    )
    if tenant_id:
        query = query.where(Tenant.id == tenant_id)
    else:
        query = query.where(Tenant.status == "active").order_by(Tenant.created_at)

    result = await db.execute(query)
    row = result.first()
    if not row:
        return {
            "tenant_id": None,
            "site_title": settings.APP_NAME,
            "site_description": None,
            "logo_url": None,
            "favicon_url": None,
            "theme_config": None,
        }

    tenant, config = row
    return {
        "tenant_id": tenant.id,
        "site_title": config.site_title if config else tenant.name,
        "site_description": config.site_description if config else None,
        "logo_url": tenant.logo_url,
        "favicon_url": tenant.favicon_url,
        "theme_config": config.theme_config if config else None,
    }
