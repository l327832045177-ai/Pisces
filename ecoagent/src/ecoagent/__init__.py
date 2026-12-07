"""海洋生态修复调查监测与成效评估智能体 · 业务库。

模块职责：
    model     核心数据对象（观测、结果、证据定位、状态枚举）
    templates 报表模板注册表（STANDARD_ID → 列映射）
    project   项目上下文（目标、站位台账、期次、事件、栽植批次）
    ingest    Excel 标准报表 → 标准观测表
    qc        质量检查
    stats     两级聚合与可比性记录
    rules     标准给定的确定性计算与判级
    imagery   影像辅助核对
    facts     事实包装配
    report    Word 报告生成
    cli       命令行入口
"""

__version__ = "0.3.0"
