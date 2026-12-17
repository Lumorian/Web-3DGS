# Web3D 离线部署与数据库规范手册

> 适用版本：v0.3+ ｜ 最后更新：2026-08-27
> 本文档说明**开发库 / 生产库的关系、"同步"语义、数据完整性保障、一键部署闭环**，
> 以及**数据库规范**，避免以后再出现"找错库 / 表遗漏 / 数据缺失"的问题。

---

## 一、核心概念：开发库 ≠ 生产库，是「同步」不是「迁移替换」

| 环境 | 数据库 | 路径 | 用途 |
|------|--------|------|------|
| **开发环境** | SQLite | `backend/web3d.db` | 本地快速开发、写代码、改表结构。**这是最全的开发库**（35 张表）。 |
| **生产环境** | PostgreSQL | 容器 `web3d-postgres`（库名 `web3d`） | 客户部署后实际运行、持久化、高性能读写。 |

**关键认知（务必遵守，避免语义混淆）：**

1. **不是"把 SQLite 迁移走、以后不用了"**。SQLite 是「开发态」数据源，PostgreSQL 是「运行态」数据库，二者长期并存。
2. 我们把开发库里的**初始化种子数据**（账号、模型、模板、配置等）**同步（sync）**到生产库，让客户拿到的系统「开箱即用」。
3. 生产库运行后产生的**业务数据**（用户上传、训练任务、操作日志等）**只存在 PostgreSQL**，不会回写 SQLite。
4. 用户升级后端镜像后，生产库数据保留（数据卷持久化），不会被覆盖。

> ⚠️ **历史坑**：曾误用 `backend/database/web3d.db`（68KB 空壳）作为开发库，已删除。
> 唯一正确的开发库是 **`backend/web3d.db`**。

---

## 二、数据库规范（硬性要求，避免遗漏）

### 2.1 ORM 表：必须在 `models/__init__.py` 显式导入

**根因教训**：`app/models/template.py`（`scene_templates`/`template_versions`）和
`app/models/llm_model.py`（`llm_model_configs`）的类**从未被 import 到 `Base.metadata`**，
导致这些表没注册进 ORM → PostgreSQL 启动不建表 → 数据缺失。

**规则：**
- 新增模型文件后，**必须**在 `app/models/__init__.py` 加一行 `from app.models.xxx import ...`。
- 该文件顶部已写明此要求。CI / 启动脚本都应能感知遗漏（见 2.4）。
- 启动时的 `schema_sync` 会 `create_all()`，自动把注册过的 ORM 表建齐。

### 2.2 非 ORM 表：必须写建表脚本放 `database/migrations/`

有些表（如 `opensplat_tasks`、`schema_dict`、`nav_menu_settings`、`nav_menu_versions`）
由**独立 raw-DDL 脚本**创建，不走 ORM。

**规则：**
- 这类表必须在 `database/migrations/*.py` 里写 `CREATE TABLE IF NOT EXISTS ...`。
- `schema_sync` 会**自动扫描** `database/migrations/*.py` 提取建表语句并 `CREATE TABLE IF NOT EXISTS`，
  **无需手工登记清单**——新增表只要写了脚本就会被自动发现。
- 绝对不要把非 ORM 表的手工清单写死在代码里（这是上一个版本遗漏 `llm_model_configs` 等表的原因）。

### 2.3 枚举值变更：约束会自动对齐，无需手动改 PG

ORM 模型的 `SQLEnum` 列若新增取值（如 `models_3d.format` 新增 `streaming`/`sog`），
旧 PostgreSQL 的 `CHECK` 约束会过期 → 插入新值报 `CheckViolation` → **整表同步静默失败**。

**保障：** `schema_sync` 第 4 步会从 ORM 的 `SQLEnum` 取值**自动推导并重建 CHECK 约束**，
缺值自动补齐，彻底消除此问题。

### 2.4 防遗漏三道防线

| 防线 | 机制 | 覆盖 |
|------|------|------|
| 编译期 | `models/__init__.py` 全量导入 | ORM 表注册 |
| 启动期 | `schema_sync`（create_all + 加列 + 自动发现非 ORM 表 + 约束对齐） | 表/列/约束结构 |
| 启动期 | `AutoSeed`（后台同步 `seed/web3d.db` 种子数据） | 初始数据行 |

---

## 三、数据完整性验证（交付前必做）

SQLite 源（`backend/web3d.db`）与 PostgreSQL 目标对比：

```bash
# 表数
sqlite3 backend/web3d.db "SELECT count(*) FROM sqlite_master WHERE type='table';"
docker exec web3d-postgres psql -U web3d_user -d web3d -c \
  "SELECT count(*) FROM information_schema.tables WHERE table_schema='public';"

# 行数（逐表）
# SQLite
python -c "import sqlite3; c=sqlite3.connect('backend/web3d.db'); ..."
# PostgreSQL
docker exec web3d-postgres psql -U web3d_user -d web3d -c \
  "SELECT table_name, (xpath(...)) FROM ...;"
```

**验收标准：**
- PG 表数 = SQLite 表数 − 1（减去 `alembic_version`，该表仅开发态用，生产不需要）
- PG 总行数 ≈ SQLite 总行数（差值为 `users` 重复键跳过的几条，正常）
- 重点表必须有数据：`models_3d`(132)、`opensplat_tasks`(51)、`schema_dict`(34)、`llm_model_configs`(≥2)

---

## 四、一键部署闭环（客户操作）

### 4.1 交付包结构（`release-offline/`）

```
release-offline/
├── deploy.bat                    # 客户一键部署脚本（Windows）
├── backend/
│   ├── docker-compose.offline.yml
│   ├── images/                  # 离线镜像 tar（已导出，含全部修复）
│   │   ├── web3d-backend.offline.tar
│   │   ├── web3d-nginx.offline.tar
│   │   ├── postgres-16-alpine.tar
│   │   ├── redis-7-alpine.tar
│   │   ├── minio-latest.tar
│   │   ├── node-current-alpine.tar   # web3d-convert 构建用
│   │   └── web3d-convert.offline.tar
│   └── seed/web3d.db            # 开发种子数据（同步到 PG 的源）
└── src/web-frontend/dist/       # 前端静态产物（nginx 挂载）
```

### 4.2 客户部署步骤

```bat
cd release-offline\backend
deploy.bat --reload      # 加载镜像 + 启动全部容器 + 自检
```

- `--reload`：检测到已加载镜像有指纹变化则跳过 `docker load`，直接重启。
- 自检：自动 `curl http://localhost:8000/health` 与 `http://localhost/` 验证前后端。
- 等待 ≤ 90 秒，看到「全部就绪」即部署成功。

### 4.3 访问地址

- 前端首页：`http://<服务器IP>/`
- 登录页：`http://<服务器IP>/login.html`
- 后端 API：`http://<服务器IP>/api/v1/...`（nginx 已正确代理，不再剥离 `/api` 前缀）

### 4.4 手动备用部署（deploy.bat 异常时）

若 `deploy.bat` 启动后仅打印几行 `[DEBUG]` 就停在 `Press any key to continue`（无 `[ERROR]`、无 `loading offline images`），说明该 bat 在本机被写入了隐藏字符/BOM，batch 解析器跳过了中间逻辑。此时**不要反复重试 bat**，直接用等价手动命令：

```bat
cd /d release-offline\backend
for %f in (images\*.tar) do docker load -i "%f"
docker compose -f docker-compose.offline.yml up -d
```

- 第 1 行加载 `images/` 下全部镜像 tar，等价于 deploy.bat 的镜像加载段。
- 第 2 行 `docker compose up -d` 启动全部容器，等价于 deploy.bat 的启动段。

**镜像变成 `<none>:<none>` 的补救**：`docker load` 后某镜像在 Docker Desktop 显示为 `<none>:<none>`（如 `web3d-backend` 变悬空），`docker compose` 会因找不到 `image: web3d-backend:offline` 这个 tag 而失败。手动补回 tag：

```bat
docker tag 8801dc348400 web3d-backend:offline   # 把 <镜像ID> 换成实际 Image ID
```

全部跑通后清理悬空/旧镜像释放空间：`docker image prune -f`。

> 排查前提：先确认 `release-offline\backend\images\*.tar` 已完整解压（应 10 个 tar）。手动命令绕过一切 bat 判断逻辑，是最终兜底方案。

---

## 五、排错速查

| 现象 | 原因 | 处理 |
|------|------|------|
| 前端所有 `/api/*` 报 404 | nginx `proxy_pass` 末尾多写 `/` 剥离了前缀 | 确认 `location /api/ { proxy_pass http://backend_api; }`（无尾斜杠） |
| 登录/查询 500 `column X does not exist` | 表结构漂移，旧表缺列 | `schema_sync` 自动加列；如仍缺，查是否漏导入 ORM |
| 整表数据为 0 但 SQLite 有 | CHECK 约束过期 / 非 ORM 表未建 | 启动日志有 `[SchemaSync]` 行；确认 `database/migrations` 有建表脚本 |
| 某张表"relation does not exist" | 非 ORM 表漏写建表脚本 | 在 `database/migrations/` 补 `CREATE TABLE IF NOT EXISTS` |
| 升级镜像后旧数据没了 | 误删了 postgres 数据卷 | 不要删 `web3d-postgres` 的数据卷；`docker compose down` 不删卷 |
| `deploy.bat` 卡在 `Press any key`、无 `[ERROR]` 无 `loading` | bat 文件隐藏字符/BOM 致解析异常 | 改用 4.4 手动命令；或 `findstr /n pause deploy.bat` 确认是否仅 1 个 pause |

---

## 六、给开发的 checklist（每次改表/加表后）

- [ ] 新模型在 `models/__init__.py` 已导入
- [ ] 非 ORM 表已在 `database/migrations/*.py` 写 `CREATE TABLE IF NOT EXISTS`
- [ ] 本地 `docker compose up` 启动无 `[SchemaSync] skip` 报错
- [ ] 改了枚举值无需手动动 PG（约束自动对齐）
- [ ] 交付前跑一遍「三、数据完整性验证」
- [ ] 重新 `docker save` 镜像并替换 `release-offline/backend/images/` 下的 tar

---

## 七、后端增量打包与本地替换（只改后端代码时）

> 只改了后端代码（如修客户崩溃 / 加接口），**不要重新打前端 / nginx / convert / 7 个基础镜像**，
> 用下面的增量流程只更新后端镜像，避免重复打包。

### 7.1 `build-backend-only.bat`（只打后端，互不干扰）

该脚本独立运行，**不调用** `build-offline.bat`，只做 4 件事：

1. 确保底座镜像已加载（训练版 `web3d-opensplat:cpu`，否则 `python:3.12-slim`）—— 本地已存在则跳过（幂等）。
2. 构建 `web3d-backend:offline`（与完整打包同一份 Dockerfile）。
3. **仅导出 `web3d-backend.offline.tar`，整体覆盖** `release-offline\backend\images\` 下的同名文件。
4. 顺手复制最新交付配置（`docker-compose.offline.yml` / `database/` / `nginx/` / `deploy.bat` / `deploy.sh`），便宜无重建。

其余 7 个基础镜像 tar（`minio` / `nginx-1.25` / `node` / `postgres-16` / `python-3.12` / `redis` / `opensplat`）+ `web3d-nginx` / `web3d-convert` 两个业务 tar **完全不重建、不覆盖**。

### 7.2 本地把 docker 的 backend 镜像换成新的（两步）

`deploy.bat` 本身**不构建**镜像，只 `docker load` tar + `docker compose up -d`。要本地替换运行中的 backend 容器，顺序是：

```bat
build-backend-only.bat            # 1) 从源码构建后端镜像 → 覆盖 web3d-backend.offline.tar
cd release-offline\backend
deploy.bat                        # 2) load 新 tar（指纹变化自动 reload）+ 重建 backend 容器
```

- 只跑 `deploy.bat`（没先 build）会 load **旧 tar**，backend 不变。
- `deploy.bat` 对未变化的 tar 按 `manifest.json` 的 SHA256 指纹跳过 `docker load`，重跑**不重复加载**那 7 个基础镜像。
- 客户侧同理：拿到新 `web3d-backend.offline.tar` → 覆盖同名文件 → `deploy.bat --stop` → `deploy.bat`。

### 7.3 铁律

- 离线镜像 tar 文件名固定，`docker save -o` 整体覆盖，不会生成带序号的副本（如 `web3d-backend (1).tar`）。
- 改后端代码后：**本地先 `build-backend-only` + `deploy` 验证跑通，再发给客户**（客户零配置，只需覆盖 tar + `deploy.bat`）。
- 升级后端镜像后生产数据卷保留，不会被覆盖（`docker compose down` 不删卷）。
