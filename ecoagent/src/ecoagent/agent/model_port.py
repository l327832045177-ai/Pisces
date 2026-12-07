"""模型端口：把「决定下一步做什么」这件事与运行时解耦。

两个实现：
* RulePolicy —— 确定性策略，无需任何模型服务即可跑通完整循环，也用作测试基准；
* OpenAICompatibleModel —— 走 OpenAI 兼容的 /chat/completions 接口，
  由模型返回结构化行动。配置见 README（ECOAGENT_MODEL_*）。

两者输出同一种 Action，运行时不做区分——这保证「换模型」不会改变运行机制。
"""
from __future__ import annotations

import json
import os
import re
import time
import urllib.error
import urllib.request
from dataclasses import dataclass, field
from typing import Protocol


@dataclass
class Action:
    thought: str
    kind: str                      # call_tool / finish / ask_user
    tool: str = ""
    arguments: dict = field(default_factory=dict)
    reason: str = ""
    final_answer: str = ""
    question: str = ""

    def to_dict(self) -> dict:
        return {"thought": self.thought, "action": self.kind, "tool": self.tool,
                "arguments": self.arguments, "reason": self.reason,
                "final_answer": self.final_answer, "question": self.question}


class ActionFormatError(ValueError):
    pass


def _fingerprint(arguments: dict) -> str:
    """参数指纹：用于判断「同一工具同一参数」是否已执行过。"""
    return json.dumps(arguments or {}, sort_keys=True, ensure_ascii=False)


def parse_action(raw: str) -> Action:
    """从模型输出中解析 JSON 行动。容忍 ```json 围栏与前后说明文字。"""
    text = raw.strip()
    fenced = re.search(r"```(?:json)?\s*(\{.*?\})\s*```", text, re.S)
    if fenced:
        text = fenced.group(1)
    else:
        start, end = text.find("{"), text.rfind("}")
        if start >= 0 and end > start:
            text = text[start:end + 1]
    try:
        payload = json.loads(text)
    except json.JSONDecodeError as exc:
        raise ActionFormatError(f"行动不是合法 JSON：{exc}") from exc

    kind = payload.get("action") or payload.get("kind") or ""
    if kind in ("tool", "call_tool", "call"):
        kind = "call_tool"
    if kind not in ("call_tool", "finish", "ask_user"):
        raise ActionFormatError(f"未知 action：{kind!r}")
    arguments = payload.get("arguments") or payload.get("args") or {}
    if not isinstance(arguments, dict):
        raise ActionFormatError("arguments 必须是对象")
    return Action(thought=payload.get("thought", ""), kind=kind,
                  tool=payload.get("tool", ""), arguments=arguments,
                  reason=payload.get("reason", ""),
                  final_answer=payload.get("final_answer", ""),
                  question=payload.get("question", ""))


class ModelPort(Protocol):
    name: str

    def choose(self, context: "AgentContextView") -> Action: ...
    def observe(self, action: Action, observation: str, ok: bool) -> None: ...


# ---------------------------------------------------------------- 上下文视图
@dataclass
class AgentContextView:
    """交给模型的最小上下文：任务、可用工具、已完成动作、最近观察。"""
    task: str
    tools: list[dict]
    steps: list[dict]
    round: int
    max_rounds: int
    project_summary: dict
    last_observation: str = ""
    directive: str = ""

    def render(self) -> str:
        lines = []
        if self.directive:
            lines += ["【运行时指令（优先级最高，必须遵守）】", self.directive, ""]
        lines += [f"任务：{self.task}", f"进度：第 {self.round}/{self.max_rounds} 轮",
                 f"项目：{json.dumps(self.project_summary, ensure_ascii=False)}", "", "可用工具："]
        for tool in self.tools:
            lines.append(f"- {tool['name']}：{tool['title']}（{tool['description']}）")
        lines.append("")
        lines.append("已执行动作：")
        if not self.steps:
            lines.append("（尚无）")
        for step in self.steps:
            status = "成功" if step["ok"] else "失败"
            lines.append(f"{step['index']}. {step['tool']} {json.dumps(step['arguments'], ensure_ascii=False)}"
                         f" → {status}：{step['observation_head']}")
        lines.append("")
        lines.append("最近一次观察（完整）：")
        lines.append(self.last_observation or "（尚无）")
        return "\n".join(lines)


SYSTEM_PROMPT = """你是海洋生态修复成效评估智能体。你的工作对象是标准监测报表、项目目标与
现行标准（GB/T 45140—2025 红树林、GB/T 45031—2024 海草床、HY/T 0455 成效评估规范）。

【第一原则：数值的出处决定可信度】
凡是会写进报告结论的数值，必须来自固化的评估工具（eco_evaluation_*、geo_image_*、
report_artifacts_*）。这些工具内部实现了标准公式、判级表与边界规则，并自动附带
「文件+工作表+单元格」证据。禁止自己心算或改写它们的输出。

【第二原则：探索可以放开，结论必须核验】
若工具面明确提供 bash_sandbox_run_python，说明部署者已在受控环境中显式启用危险的本机
Python 执行器。它不是安全沙箱，只能运行可信代码；不得尝试访问项目外文件、网络或修改报表。
执行器得到的任何数值都属于「待核验」：必须再调用 review_audit_submit_evidence 登记
（写清方法、代码摘要、证据位置），由 review_audit_decide 核定后才可以引用。
固化工具已经给出的数不需要登记。

【第三原则：不接受"看起来合理"的替代】
- 工具返回 REFUSED（缺目标值、缺对照区、缺指标项）时，就承认不能算，把缺口写进结论；
  不要用别的口径凑一个数，不要重新归一，不要估计。
- 标准有歧义的地方（表3 档位边界、表4/表3 笔误、公式百分号）已在工具里显式登记为待澄清，
  不要自行下结论。
- 不得输出"项目综合评级"或总分，除非工具明确给出。
- 未检出不是零；百分点不是百分比；不把相关性写成因果。

【行动格式】每次只输出一个 JSON，不要输出其他文字：
{"thought":"简短理由","action":"call_tool","tool":"工具名","arguments":{...},"reason":"为什么这一步"}
结束：{"thought":"...","action":"finish","final_answer":"交付说明含限制"}
需要用户补资料：{"action":"ask_user","question":"具体要什么"}

【收尾协议（运行时强制校验）】
沙箱执行满 4 次仍未登记任何结论，运行时会下发指令要求你收尾；沙箱总调用上限 8 次。
宣布 finish 时运行时会检查交付完整性：没生成报告、没做发布前检查、
用过沙箱却没登记结论，都会被驳回并告诉你缺什么。被驳回后请照指令补齐，
补不齐就直接 finish 并逐条说明缺什么、为什么缺、对结论的影响。

【纪律】
不要重复调用已经成功且参数相同的工具。工具失败两次就换路子或接受缺口，不要硬试。
arguments 只能用工具 schema 里声明的键，不要自造参数。
沙箱是用来"看清数据"的，不是用来"反复试公式"的：标准公式已经固化在工具里。"""


# ---------------------------------------------------------------- 规则策略
class RulePolicy:
    """确定性策略：按"目标 → 证据 → 计算 → 判级 → 核对 → 交付"的顺序推进，
    并根据观察结果跳过或降级后续步骤。用于离线演示与回归测试。"""

    name = "rule-policy"
    MAX_ATTEMPTS = 2          # 同一动作最多尝试 2 次，失败后改道或记录缺口

    def choose(self, ctx: AgentContextView) -> Action:
        def attempts(tool: str, args: dict) -> int:
            target = _fingerprint(args)
            return sum(1 for s in ctx.steps
                       if s["tool"] == tool and _fingerprint(s["arguments"]) == target)

        def ready(tool: str, args: dict | None = None) -> bool:
            """未成功过、且尝试次数未超上限时，才可以再排这一步。"""
            args = args or {}
            target = _fingerprint(args)
            succeeded = any(s["ok"] and s["tool"] == tool
                            and _fingerprint(s["arguments"]) == target for s in ctx.steps)
            return (not succeeded) and attempts(tool, args) < self.MAX_ATTEMPTS

        failed = {s["tool"] for s in ctx.steps if not s["ok"]}
        observations = {s["tool"]: s["observation_head"] for s in ctx.steps if s["ok"]}
        last = ctx.last_observation

        if ready("project_catalog_get_project"):
            return self._call("先确认项目对象：期次、站位与目标数量",
                              "project_catalog_get_project")

        if ready("survey_data_validate_dataset"):
            return self._call("进入计算前必须先做质量检查，确认有无阻断级问题",
                              "survey_data_validate_dataset")

        if ready("eco_evaluation_list_results"):
            return self._call("取得全部结果及状态，找出可判级项与拒算项",
                              "eco_evaluation_list_results")

        # 复算一个关键指标并复核一处判级：让「计算器」出现在轨迹里，而不是只用结果表
        if ready("eco_evaluation_compute_indicator",
                 {"indicator": "seagrass.coverage", "campaign": "T2", "zone": "SR"}):
            return self._call("独立复算末期修复区海草盖度，核对与结果表一致",
                              "eco_evaluation_compute_indicator",
                              {"indicator": "seagrass.coverage", "campaign": "T2", "zone": "SR"})

        if ready("eco_evaluation_evaluate_rules", {"result_id": "SG-03"}):
            return self._call("复核海草盖度修复率的判级与条款依据",
                              "eco_evaluation_evaluate_rules", {"result_id": "SG-03"})

        for rid in ("SG-02", "SG-03", "MG-02"):
            if ready("eco_evaluation_test_sensitivity", {"result_id": rid}):
                return self._call(f"对 {rid} 做敏感性测试，判断等级是否跨档",
                                  "eco_evaluation_test_sensitivity", {"result_id": rid})

        if ready("geo_image_inspect_asset"):
            return self._call("核对影像是否具备坐标与像元大小，决定能否量化面积",
                              "geo_image_inspect_asset")

        if ready("geo_image_measure_change") and "quantifiable" in last:
            return self._call("对可核算栅格做面积核算，并与报表表头交叉核对",
                              "geo_image_measure_change")

        if ready("report_artifacts_build_docx"):
            return self._call("资料与结果齐备，生成可编辑 Word 报告",
                              "report_artifacts_build_docx", {},
                              scopes=("analyst", "reporter"))

        docx = next((path for step in ctx.steps
                     for path in step.get("artifacts", [])
                     if str(path).lower().endswith(".docx")), "")
        if not docx:
            docx = self._extract_path(observations.get("report_artifacts_build_docx", ""))
        if docx and ready("report_artifacts_validate_report", {"docx_path": docx}):
            return self._call("发布前检查报告结构、一致性与证据覆盖",
                              "report_artifacts_validate_report",
                              {"docx_path": docx}, scopes=("analyst", "reporter"))

        if ready("standards_knowledge_search_clauses", {"query": "修复率 对照区", "limit": 3}):
            return self._call("复核「修复率」条款，确认口径与待澄清事项",
                              "standards_knowledge_search_clauses",
                              {"query": "修复率 对照区", "limit": 3})

        answer = ("已完成评估链：质量检查、指标计算、按标准判级、影像核对、报告生成与检查。"
                  "其中综合评级与部分分项按规则拒算，原因已写入报告与缺口清单。")
        if failed:
            answer += f" 以下工具未成功，相关结论已降级或标注限制：{'、'.join(sorted(failed))}。"
        return Action(thought="所有必要动作已完成或已判定不可用", kind="finish",
                      reason="已覆盖质量检查→计算→判级→核对→交付",
                      final_answer=answer)

    @staticmethod
    def _call(thought: str, tool: str, arguments: dict | None = None,
              scopes: tuple = ("analyst",)) -> Action:
        return Action(thought=thought, kind="call_tool", tool=tool,
                      arguments=arguments or {}, reason=thought)

    @staticmethod
    def _extract_path(observation: str) -> str:
        match = re.search(r'"path":\s*"([^"]+)"', observation)
        return match.group(1) if match else ""

    def observe(self, action: Action, observation: str, ok: bool) -> None:
        return None


# ---------------------------------------------------------------- 模型策略
class OpenAICompatibleModel:
    """OpenAI 兼容接口适配器（含 DeepSeek）。

    三个必须处理的真实情况：
    1. DeepSeek 推理型模型会返回 message.reasoning_content，且计入 completion_tokens，
       max_tokens 给小了会出现"推理写完、答案没写"；
    2. 模型偶尔输出散文或带围栏的 JSON，需要一次"修复"回合；
    3. 429/5xx 要退避重试，但不能无限重试。
    """

    def __init__(self, base_url: str | None = None, api_key: str | None = None,
                 model: str | None = None, timeout: int = 240, max_tokens: int = 4000,
                 temperature: float = 0.0, history_turns: int = 8):
        self.base_url = (base_url or os.environ.get("ECOAGENT_MODEL_BASE_URL")
                         or "https://api.deepseek.com").rstrip("/")
        self.api_key = api_key or os.environ.get("ECOAGENT_MODEL_API_KEY", "")
        self.model = model or os.environ.get("ECOAGENT_MODEL_NAME", "deepseek-v4-pro")
        self.timeout = timeout
        self.max_tokens = int(os.environ.get("ECOAGENT_MODEL_MAX_TOKENS", max_tokens))
        self.temperature = temperature
        self.history_turns = history_turns
        self.name = f"llm:{self.model}"
        self._turns: list[tuple[str, str]] = []
        self.usage = {"requests": 0, "prompt_tokens": 0, "completion_tokens": 0,
                      "reasoning_tokens": 0, "json_repairs": 0}
        if not self.api_key:
            raise ValueError("缺少 ECOAGENT_MODEL_API_KEY")

    # -- 上下文 -------------------------------------------------------------
    def _messages(self, context: "AgentContextView") -> list[dict]:
        messages = [{"role": "system", "content": SYSTEM_PROMPT}]
        for user_text, assistant_text in self._turns[-self.history_turns:]:
            messages.append({"role": "user", "content": user_text})
            messages.append({"role": "assistant", "content": assistant_text})
        messages.append({"role": "user", "content": context.render()})
        return messages

    # -- 单次请求 -----------------------------------------------------------
    def _request(self, messages: list[dict], max_tokens: int, json_mode: bool) -> str:
        payload = {"model": self.model, "messages": messages,
                   "temperature": self.temperature, "max_tokens": max_tokens}
        if json_mode:
            payload["response_format"] = {"type": "json_object"}
        headers = {"Content-Type": "application/json"}
        if self.api_key:
            headers["Authorization"] = f"Bearer {self.api_key}"

        last_error = ""
        for attempt in range(3):
            request = urllib.request.Request(
                f"{self.base_url}/chat/completions",
                data=json.dumps(payload, ensure_ascii=False).encode("utf-8"),
                headers=headers, method="POST")
            try:
                with urllib.request.urlopen(request, timeout=self.timeout) as response:
                    body = json.loads(response.read().decode("utf-8"))
                break
            except urllib.error.HTTPError as exc:
                detail = exc.read().decode("utf-8", "replace")[:300]
                last_error = f"HTTP {exc.code}: {detail}"
                if json_mode and exc.code == 400:      # 服务端不支持 json_object 就退回普通模式
                    payload.pop("response_format", None)
                    json_mode = False
                    continue
                if exc.code in (429, 500, 502, 503) and attempt < 2:
                    time.sleep(2 ** attempt)
                    continue
                raise ActionFormatError(f"模型调用失败：{last_error}") from exc
            except (TimeoutError, OSError) as exc:
                # socket 读超时在 3.10+ 抛 TimeoutError，不属于 URLError，必须单独兜住
                last_error = f"{type(exc).__name__}: {exc}"
                if attempt < 2:
                    time.sleep(2 ** attempt)
                    continue
                raise ActionFormatError(f"模型调用失败：{last_error}") from exc
        else:
            raise ActionFormatError(f"模型调用失败：{last_error}")

        usage = body.get("usage", {}) or {}
        self.usage["requests"] += 1
        self.usage["prompt_tokens"] += usage.get("prompt_tokens", 0)
        self.usage["completion_tokens"] += usage.get("completion_tokens", 0)
        self.usage["reasoning_tokens"] += (usage.get("completion_tokens_details") or {}).get(
            "reasoning_tokens", 0)

        message = body["choices"][0]["message"]
        content = (message.get("content") or "").strip()
        if not content:
            reasoning = (message.get("reasoning_content") or "").strip()
            raise ActionFormatError(
                f"模型没有给出最终答案（max_tokens={max_tokens}，reasoning 长度 {len(reasoning)}）。"
                "可提高 ECOAGENT_MODEL_MAX_TOKENS 或缩短上下文")
        return content

    # -- 选择行动 -----------------------------------------------------------
    def choose(self, ctx: AgentContextView) -> Action:
        base = self._messages(ctx)
        prompt = base[-1]["content"]
        messages = list(base)
        content = self._request(messages, self.max_tokens, json_mode=True)

        try:
            action = parse_action(content)
        except ActionFormatError as first_error:
            self.usage["json_repairs"] += 1
            messages = base + [
                {"role": "assistant", "content": content},
                {"role": "user", "content":
                    "上一个输出不是合法的 JSON 行动。请只输出一个 JSON 对象，不要任何解释文字、"
                    "不要 Markdown 代码围栏。字段为 thought/action/tool/arguments，"
                    "或 thought/action/finish/final_answer，或 action/ask_user/question。"},
            ]
            content = self._request(messages, self.max_tokens * 2, json_mode=False)
            try:
                action = parse_action(content)
            except ActionFormatError as second_error:
                raise ActionFormatError(
                    f"{second_error}｜原始输出前 200 字：{content[:200]}") from first_error

        self._turns.append((prompt, content))
        return action

    def observe(self, action: Action, observation: str, ok: bool) -> None:
        return None


def make_model(name: str | None = None) -> ModelPort:
    """按名字或环境变量选择模型端口。默认规则策略（离线可用）。"""
    chosen = (name or os.environ.get("ECOAGENT_MODEL", "rule")).lower()
    if chosen in ("rule", "rule-policy", "offline"):
        return RulePolicy()
    return OpenAICompatibleModel()
