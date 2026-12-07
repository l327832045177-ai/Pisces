"""标准条款检索。

数据源：工作材料/文本提取/*.txt（由参考材料 PDF 逐页提取，带 [PDF页码 N] 标记）。
只做「定位候选」，不代替原文核对——返回物理页码，正式引用必须回到 PDF 对应页。

不依赖向量库：中文标准术语集中，按词命中数与短语加权排序已足够可用，
且结果可解释、可复现（无随机性）。
"""
from __future__ import annotations

import os
import re
from functools import lru_cache
from pathlib import Path

_REPO_ROOT = Path(__file__).resolve().parents[2]

DOC_TITLES = {
    "红树林": "GB/T 45140—2025 红树林生态修复监测和效果评估技术指南",
    "海草床": "GB/T 45031—2024 海草床生态修复监测与效果评估技术指南",
    "总则": "HY/T 0455.1 海洋生态修复成效评估技术规范 第1部分 总则（本地报批稿）",
    "滩涂": "HY/T 0455.2 海洋生态修复成效评估技术规范 第2部分 滩涂（本地报批稿）",
    "海湾": "HY/T 0455.3 海洋生态修复成效评估技术规范 第3部分 海湾（本地报批稿）",
    "河口": "HY/T 0455.5 海洋生态修复成效评估技术规范 第5部分 河口（本地草稿）",
    "采购需求": "附件：采购需求书（终稿）",
}

_CLAUSE = re.compile(r"(表\s?[A-Z]?\.?\d+|\d+(?:\.\d+){1,2}|公式\s?\(?[A-Z]?\.?\d+\)?)")
_PAGE = re.compile(r"^\[PDF页码\s*(\d+)\]")


def _standards_dir() -> Path:
    override = os.environ.get("ECOAGENT_STANDARDS_DIR")
    if override:
        return Path(override)
    return _REPO_ROOT / "工作材料" / "文本提取"


def _title_for(name: str) -> str:
    for key, title in DOC_TITLES.items():
        if key in name:
            return title
    return name


@lru_cache(maxsize=1)
def _pages() -> list[dict]:
    root = _standards_dir()
    if not root.exists():
        return []
    pages: list[dict] = []
    for path in sorted(root.glob("*.txt")):
        document = _title_for(path.name)
        current, buffer = None, []
        for line in path.read_text(encoding="utf-8", errors="replace").splitlines():
            match = _PAGE.match(line.strip())
            if match:
                if current is not None and buffer:
                    pages.append({"document": document, "file": path.name,
                                  "page": current, "text": "\n".join(buffer).strip()})
                current, buffer = int(match.group(1)), []
            elif current is not None:
                buffer.append(line)
        if current is not None and buffer:
            pages.append({"document": document, "file": path.name,
                          "page": current, "text": "\n".join(buffer).strip()})
    return [p for p in pages if p["text"]]


def documents() -> list[dict]:
    seen: dict[str, dict] = {}
    for page in _pages():
        entry = seen.setdefault(page["document"], {"document": page["document"],
                                                   "file": page["file"], "pages": 0})
        entry["pages"] += 1
    return sorted(seen.values(), key=lambda d: d["document"])


def _terms(query: str) -> list[str]:
    parts = re.split(r"[\s,，。；;、（）()“”\"]+", query.strip())
    return [p for p in parts if len(p) >= 2]


def search(query: str, limit: int = 5) -> list[dict]:
    terms = _terms(query)
    if not terms:
        return []
    hit_words = 0
    scored: list[tuple[float, dict]] = []
    for page in _pages():
        text = page["text"]
        score = 0.0
        matched = 0
        for term in terms:
            count = text.count(term)
            if count:
                matched += 1
                score += count * min(len(term), 6)
                if query.strip() in text:
                    score += 20
        if not matched:
            continue
        scored.append((score, {**page, "_matched": matched}))
        hit_words += matched

    scored.sort(key=lambda item: (-item[0], item[1]["document"], item[1]["page"]))
    hits = []
    for score, page in scored[:limit]:
        hits.append({
            "document": page["document"],
            "file": page["file"],
            "page": page["page"],
            "score": round(score, 2),
            "snippet": _snippet(page["text"], terms),
            "clause_hint": _clause_hint(page["text"], terms),
        })
    return hits


def _snippet(text: str, terms: list[str], width: int = 220) -> str:
    flat = re.sub(r"\s+", "", text)
    position = -1
    for term in terms:
        position = flat.find(term)
        if position >= 0:
            break
    if position < 0:
        return flat[:width]
    start = max(0, position - width // 3)
    return flat[start:start + width]


def _clause_hint(text: str, terms: list[str]) -> str:
    window = text
    for term in terms:
        position = text.find(term)
        if position >= 0:
            window = text[max(0, position - 120):position + 160]
            break
    found = _CLAUSE.findall(window)
    unique = []
    for item in found:
        item = item.strip()
        if item not in unique and len(item) <= 12:
            unique.append(item)
    return "、".join(unique[:4])


def read_page(document: str, page: int) -> dict | None:
    for entry in _pages():
        if entry["page"] != page:
            continue
        if document in entry["document"] or document in entry["file"] or entry["document"] in document:
            return {"document": entry["document"], "file": entry["file"],
                    "page": entry["page"], "text": entry["text"]}
    return None
