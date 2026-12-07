---
description: "绑定生态项目、提供 GUI 快照并注册 ecoagent MCP 的 Pisces Host 服务。"
kind: "package-reference"
---

# @deepseek-ai/dsh-api-pisces-ecology

本插件在 Host 侧拥有当前生态项目，通过 `ctx.subprocess` 生成快照，通过 `ctx.mcpManager` 注册项目绑定的 stdio MCP。生成的 `piscesEcology` Remote 包括项目创建、绑定、快照、阶段导入、文件预览及评价配置。

`createProject` 接收项目名、编号和 `assessment: {version:1, ecosystems:[], composite:boolean}`。生态系统可多选海草床、红树林、滩涂、海湾、河口；综合成效独立勾选。`configureAssessment` 为已有项目保存或修改选择，重建MCP并刷新快照。选择写入 `.pisces-ecology.json`；初始化调用 `ecoagent.assessment_io` 生成空白评价输入和规则说明，不覆盖已有输入。六个 `eco_assessment_*` 工具与快照/报告共享 Python 规则实现，Host 不重复实现科学公式。

## 已知限制与后续工作

每个 Host 当前绑定一个项目。阶段导入支持追加或确认后覆盖；文件预览限制在项目范围内。替换 MCP 时存在管理器文档说明的短暂工具空窗。草稿规则的试算身份及专业确认由业务规则返回，不能通过界面选择绕过。
