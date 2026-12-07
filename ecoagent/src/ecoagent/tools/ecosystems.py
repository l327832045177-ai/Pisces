"""Six project-scoped MCP evaluation tools sharing the workbench rule engine."""
from ..assessment import MissingInput
from ..assessment_catalog import LABELS, catalog
from ..assessment_io import evaluate_project
from .contract import REGISTRY, ErrorCode, Status, ToolContext, ToolError, ToolResult


def _handler(system):
    def run(ctx: ToolContext, args: dict):
        if args.get("action", "evaluate") == "requirements":
            return ToolResult(status=Status.OK, result=catalog(system), summary=f"{LABELS[system]}规则、公式及资料要求")
        # These tools are deliberately uncached: project inputs may be edited by
        # the agent between calls, and the selected rule pack must be reread.
        ctx.cache.pop("pack", None)
        ctx.cache.pop("tool_results", None)
        ctx.snapshot_id = ""
        try:
            pack = ctx.pack()
            report = evaluate_project(ctx.project_root, pack.ctx, pack.dataset, pack.aggs, pack.qc, only=system)[system]
        except (MissingInput, ValueError, OSError) as error:
            raise ToolError(ErrorCode.MISSING_INPUT, str(error), hint="先确认项目评价类型，再按requirements补充项目中的评价输入.json") from error
        ready = report["status"] == "OK"
        return ToolResult(status=Status.OK if ready else Status.PARTIAL, result=report,
                          summary=f"{LABELS[system]}：{len(report['results'])}项结果，{len(report['gaps'])}项待补资料/待核定；来源版本见结果",
                          warnings=report["warnings"])
    return run


TOOLS = tuple("eco_assessment_" + system for system in LABELS)
for _system, _label in LABELS.items():
    REGISTRY.tool(
        name="eco_assessment_" + _system, title=_label + "评价",
        description=f"按项目选定的{_label}规则评价。requirements返回指标、公式、资料和权重要求；evaluate读取项目评价输入和标准报表，返回数值、证据、版本、缺口及适用等级。不凭空补分。",
        input_schema={"type":"object","properties":{"action":{"type":"string","enum":["requirements","evaluate"]}},"required":[]},
        cacheable=False,
    )(_handler(_system))
    REGISTRY.set_profiles("eco_assessment_" + _system, ("full", "core"))
