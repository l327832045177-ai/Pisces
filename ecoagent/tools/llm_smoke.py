"""模型端口冒烟测试：只问一轮，验证「能不能拿到合法的结构化行动」。

用法（密钥从环境变量读，不落盘）：
    $env:ECOAGENT_MODEL_API_KEY = "..."
    $env:ECOAGENT_MODEL_NAME    = "deepseek-v4-pro"
    python tools/llm_smoke.py [样例根目录]
"""
from __future__ import annotations

import json
import os
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "src"))

from ecoagent.agent.model_port import AgentContextView, OpenAICompatibleModel  # noqa: E402
from ecoagent.tools import REGISTRY, ToolContext                              # noqa: E402

FIXTURE = ROOT / "交付成果" / "海洋生态修复功能测试样例"


def main(argv: list[str]) -> int:
    project = Path(argv[1]).resolve() if len(argv) > 1 else FIXTURE
    model = OpenAICompatibleModel()
    print(f"model={model.model}  base={model.base_url}")

    ctx = ToolContext(project_root=project)
    tools = REGISTRY.describe_for("analyst")
    view = AgentContextView(
        task="对本项目的生态修复成效开展评估。条件不满足的指标不要强行计算。",
        tools=tools, steps=[], round=1, max_rounds=24,
        project_summary={"project_id": "DEMO-QJ"}, last_observation="")

    action = model.choose(view)
    print("\n--- 解析出的行动 ---")
    print(json.dumps(action.to_dict(), ensure_ascii=False, indent=2))
    print("\n--- token 用量 ---")
    print(json.dumps(model.usage, ensure_ascii=False))

    problems = []
    if action.kind not in ("call_tool", "finish", "ask_user"):
        problems.append("action 类型非法")
    if action.kind == "call_tool" and REGISTRY.get(action.tool) is None:
        problems.append(f"工具不存在：{action.tool}")
    if problems:
        print("\n失败：" + "；".join(problems))
        return 1
    print("\n模型端口冒烟通过")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
