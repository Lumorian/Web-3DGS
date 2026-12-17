"""
资源工具域网关（Resource Tools Gateway）—— AI 调 CLI/API/SDK 的统一后端出口
===========================================================================
安全设计（§8 安全护栏 + §6.3 资源工具域 + §17.2 数据层铁律）：
1. **deny 规则前置**：`rm -rf` / `DROP TABLE` / `mkfs` 等高危组合直接拒绝（核心诉求③防误删）
2. **只读命令白名单**：仅允许无副作用命令（ls/cat/head/tail/df/ps 等），参数化执行
3. **沙箱执行**：shell=False（杜绝注入）+ timeout + cwd 限定
4. **API 代理白名单**：域名白名单，密钥不出后端
5. **全量审计**：每次执行写 AuditLog（复用 audit_logs 表），可追溯

端点（均需登录鉴权）：
- POST /api/v1/resource/exec   Shell 命令（沙箱）
- POST /api/v1/resource/api    HTTP API 代理（白名单）
- POST /api/v1/resource/sdk    SDK 调用（注册表，未注册拒绝）
"""
from __future__ import annotations

import logging
import shlex
import subprocess
from pathlib import Path
from typing import Optional

import httpx
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from app.database import get_db
from app.dependencies import get_current_user
from app.models.audit_log import AuditLog
from app.models.user import User
from sqlalchemy.ext.asyncio import AsyncSession

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/resource", tags=["资源工具域"])

# 工作目录：backend 上一级（项目根），避免误操作系统目录
WORKDIR = Path(__file__).resolve().parent.parent.parent.parent

# ==================== 安全规则 ====================

# 高危模式（任意位置命中即 deny，先于白名单）
DENY_PATTERNS = [
    "rm -rf", "rm -fr", "rm -R",
    "DROP TABLE", "DROP DATABASE", "TRUNCATE",
    "mkfs", "fdisk", "format", "dd if=",
    "> /dev/sd", "> /dev/hd",
    ":(){", "shutdown", "reboot", "halt", "poweroff",
    "chmod -R 777 /", "chown -R",
    "curl", "wget",  # 禁止下载执行（防供应链风险）
    "sudo ", "su ",
    "&&", "||", "|", ";", "`", "$(",  # 禁止复合命令
]

# 只读命令白名单策略：命令 → 允许的子命令（None = 任意参数均只读安全）
# ★ 只校验命令名不够：git/find 等带破坏性子命令（git reset --hard / find -delete）必须拒绝
READONLY_CMD_POLICY: dict[str, set[str] | None] = {
    "ls": None, "dir": None, "pwd": None, "echo": None,
    "cat": None, "head": None, "tail": None,
    "df": None, "du": None, "ps": None, "whoami": None,
    "date": None, "hostname": None, "uname": None,
    "tree": None, "wc": None, "stat": None, "printenv": None, "env": None,
    # git：仅允许纯查询子命令（status/log/diff/rev-parse/ls-files/show）
    "git": {"status", "log", "diff", "rev-parse", "ls-files", "show"},
    "find": None,  # 参数级 deny 见 FIND_DENY_ARGS
}

# find 破坏性/危险参数（命中即拒绝）
FIND_DENY_ARGS = {"-delete", "-exec", "-execdir", "-ok", "-okdir"}

# API 代理白名单域名（env 可扩展：RESOURCE_ALLOWED_HOSTS，逗号分隔）
DEFAULT_ALLOWED_HOSTS = {"localhost", "127.0.0.1"}


def _allowed_hosts() -> set[str]:
    try:
        from app.config import settings
        extra = getattr(settings, "RESOURCE_ALLOWED_HOSTS", "") or ""
        hosts = {h.strip().lower() for h in extra.split(",") if h.strip()}
        return DEFAULT_ALLOWED_HOSTS | hosts
    except Exception:
        return DEFAULT_ALLOWED_HOSTS


async def _write_audit(db: AsyncSession, user: User, action: str, target: str, status: str, detail: str):
    """写入审计日志（复用 audit_logs 表）。"""
    log = AuditLog(
        user_id=str(user.id),
        username=getattr(user, "username", None) or str(user.id),
        action=action,
        target_type="resource",
        target_name=target,
        status=status,
        detail=detail[:500],
    )
    db.add(log)
    await db.commit()


# ==================== 请求模型 ====================

class ExecRequest(BaseModel):
    cmd: str = Field(..., min_length=1, max_length=500, description="要执行的只读命令，如 ls -la")
    dryRun: bool = False


class ApiRequest(BaseModel):
    method: str = Field(..., pattern="^(GET|POST|PUT|DELETE)$")
    url: str = Field(..., min_length=1, max_length=500)
    body: Optional[dict] = None


class SdkRequest(BaseModel):
    sdk: str = Field(..., min_length=1, max_length=100)
    method: str = Field(..., min_length=1, max_length=100)
    args: Optional[dict] = None


# ==================== 端点 ====================

@router.post("/exec")
async def resource_exec(
    req: ExecRequest,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """沙箱执行只读命令（白名单 + deny + 参数化 + timeout）。"""
    cmd_line = req.cmd.strip()

    # 1) deny 规则（大小写不敏感，先于白名单）
    lower = cmd_line.lower()
    for pat in DENY_PATTERNS:
        if pat in lower:
            await _write_audit(db, current_user, "resource.exec", req.cmd, "denied", f"高危命令被拦截: {pat}")
            raise HTTPException(status_code=403, detail=f"高危命令已拦截（{pat}），如需删除请走系统删除功能")

    # 2) 白名单命令校验（命令 + 子命令策略）
    try:
        parts = shlex.split(cmd_line)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=f"命令解析失败: {e}")
    if not parts:
        raise HTTPException(status_code=400, detail="命令为空")
    cmd = parts[0]
    # ★ 注意：不能用 get() 判空——值为 None 表示「任意参数安全」，与「命令不存在」不可混淆
    if cmd not in READONLY_CMD_POLICY:
        await _write_audit(db, current_user, "resource.exec", req.cmd, "denied", "命令不在只读白名单")
        raise HTTPException(status_code=403, detail=f"命令 {cmd} 不在只读白名单")
    policy = READONLY_CMD_POLICY[cmd]
    # 子命令策略：git 仅允许查询类子命令
    if policy and parts[1:] and parts[1] not in policy:
        await _write_audit(db, current_user, "resource.exec", req.cmd, "denied", f"子命令 {parts[1]} 不在允许集合")
        raise HTTPException(status_code=403, detail=f"git 子命令 {parts[1]} 不在只读集合（允许: {sorted(policy)}）")
    # find 参数级 deny（-delete/-exec 等破坏性）
    if cmd == "find" and any(a in FIND_DENY_ARGS for a in parts[1:]):
        await _write_audit(db, current_user, "resource.exec", req.cmd, "denied", "find 含破坏性参数")
        raise HTTPException(status_code=403, detail="find 含破坏性参数（-delete/-exec 等），已拒绝")

    if req.dryRun:
        return {"ok": True, "stdout": f"[dry-run] {cmd_line}", "stderr": "", "exit_code": 0}

    # 3) 参数化执行（shell=False，杜绝注入）
    try:
        proc = subprocess.run(
            parts,
            cwd=str(WORKDIR),
            capture_output=True,
            text=True,
            timeout=10,
            check=False,
        )
    except subprocess.TimeoutExpired:
        await _write_audit(db, current_user, "resource.exec", req.cmd, "failed", "执行超时(10s)")
        raise HTTPException(status_code=504, detail="命令执行超时(10s)")
    except Exception as e:
        await _write_audit(db, current_user, "resource.exec", req.cmd, "failed", f"执行异常: {e}")
        raise HTTPException(status_code=500, detail=f"执行异常: {e}")

    status = "success" if proc.returncode == 0 else "failed"
    await _write_audit(db, current_user, "resource.exec", req.cmd, status,
                       f"exit={proc.returncode} out={(proc.stdout or '')[:200]}")
    return {
        "ok": proc.returncode == 0,
        "stdout": (proc.stdout or "")[:2000],
        "stderr": (proc.stderr or "")[:1000],
        "exit_code": proc.returncode,
    }


@router.post("/api")
async def resource_api(
    req: ApiRequest,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """HTTP API 代理（域名白名单，密钥不出后端）。"""
    from urllib.parse import urlparse
    try:
        parsed = urlparse(req.url)
        host = (parsed.hostname or "").lower()
    except Exception:
        host = ""
    if host not in _allowed_hosts():
        await _write_audit(db, current_user, "resource.api", req.url, "denied", f"域名不在白名单: {host}")
        raise HTTPException(status_code=403, detail=f"域名 {host or req.url} 不在白名单")

    if req.method == "DELETE":
        # DELETE 为破坏性操作：需 confirmed 标记（核心诉求③）
        await _write_audit(db, current_user, "resource.api", req.url, "blocked", "DELETE 需确认后执行")
        raise HTTPException(status_code=403, detail="DELETE 为破坏性操作，需显式确认（后续版本支持 confirm）")

    try:
        async with httpx.AsyncClient(timeout=10, follow_redirects=False) as client:
            resp = await client.request(req.method, req.url, json=req.body)
    except Exception as e:
        await _write_audit(db, current_user, "resource.api", req.url, "failed", f"代理异常: {e}")
        raise HTTPException(status_code=502, detail=f"代理异常: {e}")

    status = "success" if resp.status_code < 400 else "failed"
    await _write_audit(db, current_user, "resource.api", req.url, status, f"HTTP {resp.status_code}")
    return {"ok": resp.status_code < 400, "status": resp.status_code, "data": _safe_json(resp)}


@router.post("/sdk")
async def resource_sdk(
    req: SdkRequest,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """SDK 调用（注册表白名单；未注册拒绝）。"""
    registered = {"three", "tensorflow"}  # 预留注册表（可扩展为 DB 表）
    if req.sdk not in registered:
        await _write_audit(db, current_user, "resource.sdk", f"{req.sdk}.{req.method}", "denied", "SDK 未注册")
        raise HTTPException(status_code=403, detail=f"SDK {req.sdk} 未注册（当前允许: {sorted(registered)}）")
    # 真实 SDK 调用在宿主环境实现（浏览器/Node 沙箱），当前返回注册成功占位
    await _write_audit(db, current_user, "resource.sdk", f"{req.sdk}.{req.method}", "success", "SDK 注册表命中")
    return {"ok": True, "data": {"sdk": req.sdk, "method": req.method, "registered": True}}


def _safe_json(resp) -> dict:
    try:
        return resp.json()
    except Exception:
        return {"text": resp.text[:500]}
