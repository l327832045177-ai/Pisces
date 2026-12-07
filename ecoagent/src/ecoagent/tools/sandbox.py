"""Python 探索执行器与 review_audit MCP 服务。

设计要点（这也是对「让模型在沙箱里自己写代码」这一路线的约束条件）：

* 沙箱只做**探索性**工作：读报表、试算、查结构。它的输出默认是「待核验」，
  不能直接进报告结论。
* `python -I` 不是操作系统安全沙箱，无法阻止主机文件访问或联网。因此执行器默认关闭，
  只有部署者显式设置 `ECOAGENT_ENABLE_UNSAFE_SANDBOX=1` 才会进入可用工具面。
* 启用后仍对整个项目树做执行前后摘要，发现改动即判定越权；这只是审计兜底，
  不能代替容器、低权限账户、只读挂载和网络隔离。
* 任何探索结论必须经 `review_audit_submit_evidence` 登记、并经 `review_audit_decide`
  核定后，才可以被引用。
"""
from __future__ import annotations

import hashlib
import json
import os
import re
import subprocess
import sys
import tempfile
import time
import uuid
from contextlib import contextmanager
from pathlib import Path

from .contract import REGISTRY, ErrorCode, Status, ToolContext, ToolError, ToolResult

MAX_SOURCE_BYTES = 60_000
MAX_OUTPUT_CHARS = 20_000
DEFAULT_TIMEOUT = 60
MAX_TIMEOUT = 180
UNSAFE_SANDBOX_ENV = "ECOAGENT_ENABLE_UNSAFE_SANDBOX"


def sandbox_enabled() -> bool:
    return os.environ.get(UNSAFE_SANDBOX_ENV, "").strip() == "1"


def _ok(result=None, summary: str = "", *, evidence=None, warnings=None,
        quality=None, artifacts=None, status: Status = Status.OK) -> ToolResult:
    return ToolResult(status=status, result=result, summary=summary,
                      evidence_refs=evidence or [], warnings=warnings or [],
                      quality=quality or {}, artifacts=artifacts or [])


def _tree_digest(root: Path, excluded: tuple[Path, ...] = ()) -> str:
    """对项目目录做全树摘要，用于审计显式启用的探索执行器。"""
    if not root.exists():
        return ""
    excluded_resolved = tuple(p.resolve() for p in excluded)
    digest = hashlib.sha256()
    for path in sorted(root.rglob("*")):
        if path.is_file():
            resolved = path.resolve()
            if any(resolved == item or item in resolved.parents for item in excluded_resolved):
                continue
            digest.update(str(path.relative_to(root)).encode("utf-8"))
            digest.update(hashlib.sha256(path.read_bytes()).digest())
    return digest.hexdigest()


def _sandbox_env() -> dict:
    keep = ("PATH", "SYSTEMROOT", "WINDIR", "TEMP", "TMP", "PATHEXT",
            "COMSPEC", "APPDATA", "LOCALAPPDATA", "USERPROFILE")
    env = {k: os.environ[k] for k in keep if k in os.environ}
    env["PYTHONIOENCODING"] = "utf-8"
    env["PYTHONDONTWRITEBYTECODE"] = "1"
    # 显式清掉代理与密钥，避免沙箱代码把数据带出去
    for name in list(env):
        if re.search(r"(PROXY|API_KEY|TOKEN|SECRET)", name, re.I):
            env.pop(name, None)
    return env


@REGISTRY.tool(
    name="bash_sandbox_run_python",
    title="执行 Python（默认关闭）",
    description=(
        "危险的本机 Python 执行器，默认关闭。它不是操作系统安全沙箱；只有部署者明确设置 "
        "ECOAGENT_ENABLE_UNSAFE_SANDBOX=1 后才可用于可信代码的探索性工作。不得处理不可信代码。"
        "执行输出属于「待核验」，不能直接作为报告结论，"
        "必须再调用 review_audit_submit_evidence 登记。固化口径的计算请优先用 eco_evaluation_* 工具。"),
    input_schema={
        "type": "object",
        "properties": {
            "source": {"type": "string", "minLength": 1,
                       "description": "要执行的可信 Python 源码"},
            "purpose": {"type": "string", "maxLength": 500,
                        "description": "这段代码要验证什么（一句话）"},
            "timeout_s": {"type": "integer", "minimum": 1, "maximum": MAX_TIMEOUT,
                          "description": f"超时秒数，默认 {DEFAULT_TIMEOUT}，上限 {MAX_TIMEOUT}"},
        },
        "required": ["source"],
    },
    scopes=("analyst", "reporter"),
    read_only=False,
    availability=sandbox_enabled,
    unavailable_hint=(
        "该执行器不具备操作系统级隔离，已默认关闭。若在隔离容器或专用低权限账户中运行可信代码，"
        f"可由部署者设置 {UNSAFE_SANDBOX_ENV}=1。"),
)
def run_python(ctx: ToolContext, args: dict) -> ToolResult:
    # 模型常把参数写成 code / py / script，这里做别名收敛，避免因命名差异浪费一轮
    source = (args.get("source") or args.get("code") or args.get("py")
              or args.get("script") or "")
    if not source:
        raise ToolError(ErrorCode.INVALID_ARGUMENT,
                        "缺少 source 参数（要执行的 Python 源码）")
    if len(source.encode("utf-8")) > MAX_SOURCE_BYTES:
        raise ToolError(ErrorCode.RESOURCE_LIMIT,
                        f"代码超过 {MAX_SOURCE_BYTES} 字节，请拆分后再执行")
    timeout = int(args.get("timeout_s", DEFAULT_TIMEOUT))
    purpose = args.get("purpose", "")

    project_root = Path(ctx.project_root).resolve()
    data_root = project_root / "01_项目输入"
    artifacts_root = Path(ctx.artifacts_dir).resolve() if ctx.artifacts_dir else None
    excluded = (artifacts_root,) if artifacts_root else ()
    before = _tree_digest(project_root, excluded)

    workspace = Path(ctx.artifacts_dir or Path(tempfile.gettempdir())) / "unsafe-python" / uuid.uuid4().hex[:8]
    workspace.mkdir(parents=True, exist_ok=True)
    script = workspace / "explore.py"
    script.write_text(source, encoding="utf-8")
    digest = hashlib.sha256(source.encode("utf-8")).hexdigest()

    env = _sandbox_env()
    env["ECOAGENT_PROJECT_ROOT"] = str(project_root)
    env["ECOAGENT_DATA_ROOT"] = str(data_root)
    env["ECOAGENT_WORKSPACE"] = str(workspace)

    started = time.time()
    timed_out = False
    try:
        completed = subprocess.run(
            [sys.executable, "-I", "-X", "utf8", str(script)],
            cwd=str(workspace), env=env, capture_output=True,
            timeout=timeout, text=True, encoding="utf-8", errors="replace")
        stdout, stderr, code = completed.stdout, completed.stderr, completed.returncode
    except subprocess.TimeoutExpired as exc:
        timed_out = True
        stdout = (exc.stdout or "") if isinstance(exc.stdout, str) else ""
        stderr = f"执行超过 {timeout}s 被终止"
        code = -1
    elapsed = int((time.time() - started) * 1000)

    after = _tree_digest(project_root, excluded)
    tampered = bool(before and after and before != after)

    produced = []
    for path in sorted(workspace.rglob("*")):
        if path.is_file() and path.name != "explore.py":
            produced.append({"name": str(path.relative_to(workspace)),
                             "bytes": path.stat().st_size})
    produced = produced[:20]

    payload = {
        "exit_code": code,
        "stdout": stdout[:MAX_OUTPUT_CHARS],
        "stderr": stderr[:MAX_OUTPUT_CHARS],
        "truncated": len(stdout) > MAX_OUTPUT_CHARS or len(stderr) > MAX_OUTPUT_CHARS,
        "timed_out": timed_out,
        "duration_ms": elapsed,
        "workspace": str(workspace),
        "source_sha256": digest,
        "purpose": purpose,
        "produces": produced,
        "project_unchanged": not tampered,
    }

    warnings = [
        "本机 Python 执行器不是安全沙箱；仅可运行可信代码",
        "执行输出为「待核验」，不得直接作为报告结论；请用 review_audit_submit_evidence 登记",
    ]
    if tampered:
        warnings.append("检测到项目目录内容发生变化，执行器越权写入，结果不可采用且不会自动回滚")
    if timed_out:
        warnings.append(f"执行超时（{timeout}s），结果可能不完整")

    status = Status.OK
    if tampered:
        status = Status.FAILED
    elif timed_out or code != 0:
        status = Status.PARTIAL

    return _ok(payload, f"沙箱执行结束：exit={code}，耗时 {elapsed}ms"
                        + ("（超时）" if timed_out else ""),
               status=status, warnings=warnings,
               quality={"purpose": purpose, "workspace": str(workspace)})


# ---------------------------------------------------------------- 核验登记
def _queue_path(ctx: ToolContext) -> Path:
    if ctx.artifacts_dir:
        base = Path(ctx.artifacts_dir)
    else:
        root = str(Path(ctx.project_root).expanduser().resolve())
        project_key = hashlib.sha256(root.encode("utf-8")).hexdigest()[:16]
        run_key = re.sub(r"[^A-Za-z0-9_.-]+", "_", ctx.run_id or "default")[:64]
        base = Path(tempfile.gettempdir()) / "ecoagent_artifacts" / project_key / run_key
    base.mkdir(parents=True, exist_ok=True)
    return base / "review_queue.jsonl"


@contextmanager
def _queue_lock(path: Path):
    """用独立锁文件保护追加和整体替换；同一锁可跨进程工作。"""
    lock_path = path.with_suffix(path.suffix + ".lock")
    lock_path.parent.mkdir(parents=True, exist_ok=True)
    with open(lock_path, "a+b") as handle:
        handle.seek(0, os.SEEK_END)
        if handle.tell() == 0:
            handle.write(b"0")
            handle.flush()
        handle.seek(0)
        if os.name == "nt":
            import msvcrt
            msvcrt.locking(handle.fileno(), msvcrt.LK_LOCK, 1)
        else:  # pragma: no cover - Windows 为当前交付环境
            import fcntl
            fcntl.flock(handle.fileno(), fcntl.LOCK_EX)
        try:
            yield
        finally:
            handle.seek(0)
            if os.name == "nt":
                import msvcrt
                msvcrt.locking(handle.fileno(), msvcrt.LK_UNLCK, 1)
            else:  # pragma: no cover
                import fcntl
                fcntl.flock(handle.fileno(), fcntl.LOCK_UN)


def _read_queue_file(path: Path) -> list[dict]:
    if not path.exists():
        return []
    items = []
    for line_no, line in enumerate(path.read_text(encoding="utf-8").splitlines(), 1):
        line = line.strip()
        if line:
            try:
                items.append(json.loads(line))
            except json.JSONDecodeError as exc:
                raise ToolError(
                    ErrorCode.TOOL_ERROR,
                    f"核验队列损坏：{path.name} 第 {line_no} 行不是合法 JSON",
                    hint="请从备份恢复该队列，或由管理员隔离损坏行") from exc
    return items


def _read_queue(ctx: ToolContext) -> list[dict]:
    path = _queue_path(ctx)
    with _queue_lock(path):
        return _read_queue_file(path)


def _append_queue(ctx: ToolContext, record: dict) -> None:
    path = _queue_path(ctx)
    with _queue_lock(path):
        with open(path, "a", encoding="utf-8") as handle:
            handle.write(json.dumps(record, ensure_ascii=False) + "\n")
            handle.flush()
            os.fsync(handle.fileno())


def _replace_queue(path: Path, items: list[dict]) -> None:
    temporary = path.with_name(f".{path.name}.{uuid.uuid4().hex}.tmp")
    try:
        with open(temporary, "w", encoding="utf-8") as handle:
            for item in items:
                handle.write(json.dumps(item, ensure_ascii=False) + "\n")
            handle.flush()
            os.fsync(handle.fileno())
        os.replace(temporary, path)
    finally:
        if temporary.exists():
            temporary.unlink()


@REGISTRY.tool(
    name="review_audit_submit_evidence",
    title="登记待核验结论",
    description=(
        "把一条来自沙箱探索（或人工推断）的结论登记为「待核验」。登记后仍不能进报告，"
        "必须经 review_audit_decide 核定。登记时必须写清方法、代码摘要与证据位置，"
        "否则无法复核。固化工具已给出的数值不需要登记。"),
    input_schema={
        "type": "object",
        "properties": {
            "claim": {"type": "string", "minLength": 1, "maxLength": 2000,
                      "description": "结论原文，一句话"},
            "value": {"type": "number", "description": "数值（如有）"},
            "unit": {"type": "string", "description": "单位"},
            "method": {"type": "string", "minLength": 1, "maxLength": 4000,
                       "description": "怎么算出来的"},
            "source_sha256": {"type": "string", "description": "沙箱代码摘要，便于复算"},
            "evidence_paths": {"type": "array", "maxItems": 100,
                               "items": {"type": "string", "minLength": 1, "maxLength": 1000},
                               "description": "依据的文件/单元格定位"},
            "limitation": {"type": "string", "description": "这条结论的适用边界"},
        },
        "required": ["claim", "method"],
    },
    scopes=("analyst", "reporter"),
    read_only=False,
)
def submit_evidence(ctx: ToolContext, args: dict) -> ToolResult:
    record = {
        "id": f"REV_{uuid.uuid4().hex[:10]}",
        "claim": args["claim"],
        "value": args.get("value"),
        "unit": args.get("unit", ""),
        "method": args["method"],
        "source_sha256": args.get("source_sha256", ""),
        "evidence_paths": args.get("evidence_paths", []),
        "limitation": args.get("limitation", ""),
        "status": "pending",
        "submitted_at": time.strftime("%Y-%m-%d %H:%M:%S"),
        "decisions": [],
    }
    _append_queue(ctx, record)
    return _ok(record, f"已登记待核验结论 {record['id']}",
               warnings=["登记不等于采纳：核定前不得写入报告结论"])


@REGISTRY.tool(
    name="review_audit_list",
    title="查看核验队列",
    description="列出已登记的待核验/已核定/已驳回结论，用于确认哪些探索结论还没闭环。",
    input_schema={
        "type": "object",
        "properties": {
            "status": {"type": "string", "enum": ["pending", "approved", "rejected"],
                       "description": "按状态过滤"},
        },
        "required": [],
    },
    cacheable=False,
)
def list_evidence(ctx: ToolContext, args: dict) -> ToolResult:
    items = _read_queue(ctx)
    if args.get("status"):
        items = [i for i in items if i.get("status") == args["status"]]
    pending = sum(1 for i in items if i.get("status") == "pending")
    return _ok(items, f"核验队列 {len(items)} 条，其中待核验 {pending} 条")


@REGISTRY.tool(
    name="review_audit_decide",
    title="核定结论",
    description="对待核验结论作出采纳或驳回决定，并记录评审人与理由。只有 approved 的结论可被引用。",
    input_schema={
        "type": "object",
        "properties": {
            "evidence_id": {"type": "string", "minLength": 1},
            "decision": {"type": "string", "enum": ["approved", "rejected"]},
            "reviewer": {"type": "string", "minLength": 1, "maxLength": 200,
                         "description": "评审人"},
            "note": {"type": "string", "maxLength": 4000, "description": "评审意见"},
        },
        "required": ["evidence_id", "decision", "reviewer"],
    },
    scopes=("analyst", "reporter"),
    read_only=False,
)
def decide(ctx: ToolContext, args: dict) -> ToolResult:
    path = _queue_path(ctx)
    with _queue_lock(path):
        items = _read_queue_file(path)
        target = next((i for i in items if i.get("id") == args["evidence_id"]), None)
        if target is None:
            raise ToolError(ErrorCode.MISSING_INPUT, f"未找到结论 {args['evidence_id']}")
        target["status"] = args["decision"]
        target.setdefault("decisions", []).append({
            "decision": args["decision"], "reviewer": args["reviewer"],
            "note": args.get("note", ""), "at": time.strftime("%Y-%m-%d %H:%M:%S"),
        })
        _replace_queue(path, items)
    return _ok(target, f"{args['evidence_id']} 已{('采纳' if args['decision'] == 'approved' else '驳回')}")
