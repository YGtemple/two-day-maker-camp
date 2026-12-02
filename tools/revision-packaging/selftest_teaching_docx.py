#!/usr/bin/env python3
"""Independent fixture/structure and failure-path checks; writes only here."""
from __future__ import annotations

import hashlib
import json
from pathlib import Path
import sys
import uuid

sys.dont_write_bytecode = True
from docx import Document
from docx.oxml.ns import qn
from docx.shared import Mm
import build_teaching_docx as converter

ROOT = Path(__file__).resolve().parent
FIXTURE = ROOT / "fixtures" / "teaching-smoke.md"


def run():
    output_dir = (ROOT / "selftest-results" / uuid.uuid4().hex[:12]).resolve()
    assert output_dir.is_relative_to(ROOT)
    output_dir.mkdir(parents=True)
    checks = []

    def check(name, passed):
        checks.append({"name": name, "passed": bool(passed)})
        if not passed:
            raise AssertionError(name)

    def rejects(name, action, exception=converter.ConversionError):
        try:
            action()
        except exception:
            check(name, True)
        else:
            check(name, False)

    before = hashlib.sha256(FIXTURE.read_bytes()).hexdigest()
    source = FIXTURE.read_text(encoding="utf-8")
    output = output_dir / "teaching-smoke.docx"
    summary = converter.build(FIXTURE, output)
    doc = Document(str(output))
    paragraphs = doc.paragraphs
    table = doc.tables[0]
    check("saved DOCX reopened and passed internal validation", summary["reopened_content_and_structure"] == "passed")
    check("exact sample block counts", summary["blocks"] == 15 and len(paragraphs) == 14 and len(doc.tables) == 1)
    check("h1 preserved as native Heading 1", paragraphs[0].text == "两天造物营修订教案 · 工具自测" and paragraphs[0].style.name == "Heading 1")
    check("both h2 and h3 preserved", [p.style.name for p in paragraphs if p.style.name.startswith("Heading")] == ["Heading 1", "Heading 2", "Heading 3", "Heading 2"])
    check("Chinese paragraph exact", paragraphs[1].text == "这是中文强调、斜体提示与代码 CAMP_01，保留原有文字。")
    check("actual bold run", any(r.text == "中文强调" and r.bold for r in paragraphs[1].runs))
    check("actual italic run", any(r.text == "斜体提示" and r.italic for r in paragraphs[1].runs))
    check("actual inline code run", any(r.text == "代码 CAMP_01" and r.font.name == "Consolas" for r in paragraphs[1].runs))
    check("nested bullet text exact", any(p.text == "记录员保留关键步骤。" for p in paragraphs))
    list_paragraphs = [p for p in paragraphs if p.style.name == "Teaching List"]
    check("eight actual list items", len(list_paragraphs) == 8 and all(p._p.pPr.numPr is not None for p in list_paragraphs))
    check("list level preserves nesting", [p._p.pPr.numPr.ilvl.val for p in list_paragraphs] == [0, 0, 1, 1, 0, 0, 0, 0])
    check("numbered sequence uses shared native numId", list_paragraphs[0]._p.pPr.numPr.numId.val == list_paragraphs[1]._p.pPr.numPr.numId.val)
    check("separate numbered list restarts with a new numId", list_paragraphs[-1]._p.pPr.numPr.numId.val == list_paragraphs[-2]._p.pPr.numPr.numId.val and list_paragraphs[-1]._p.pPr.numPr.numId.val != list_paragraphs[0]._p.pPr.numPr.numId.val)
    check("list markers not typed into text", list_paragraphs[0].text == "观察老师的示范。" and list_paragraphs[-2].text == "先保存作品。")
    numbering = doc.part.numbering_part.element
    last_num_id = str(list_paragraphs[-1]._p.pPr.numPr.numId.val)
    last_num = next(node for node in numbering.findall(qn("w:num")) if node.get(qn("w:numId")) == last_num_id)
    check("source list start 5 preserved", last_num.find(qn("w:lvlOverride")).find(qn("w:startOverride")).get(qn("w:val")) == "5")
    tags = [node.tag for node in numbering]
    check("numbering definitions follow Word schema order", max(i for i, tag in enumerate(tags) if tag == qn("w:abstractNum")) < min(i for i, tag in enumerate(tags) if tag == qn("w:num")))
    check("native table exact dimensions", len(table.rows) == 4 and len(table.columns) == 3)
    check("table header text exact", [cell.text for cell in table.rows[0].cells] == ["时间", "教学活动", "教师提示"])
    check("table cell emphasis preserved", table.cell(1, 1).text == "开场与小组分工" and any(run.text == "开场" and run.bold for run in table.cell(1, 1).paragraphs[0].runs))
    check("escaped pipe retained in cell", table.cell(2, 2).text == "保留空格、中文与符号 A|B")
    check("pipe inside inline code does not split cell", table.cell(3, 2).text == "允许a|b代码与转义*星号*")
    check("HTML code preserved as text", table.cell(2, 1).text == "编写<h1>标题</h1>")
    check("true repeating table header", table.rows[0]._tr.trPr.find(qn("w:tblHeader")).get(qn("w:val")) == "true")
    check("rows may split across pages", all(row._tr.get_or_add_trPr().find(qn("w:cantSplit")) is None for row in table.rows))
    section = doc.sections[0]
    check("A4 portrait", abs(section.page_width - Mm(210)) < Mm(0.05) and abs(section.page_height - Mm(297)) < Mm(0.05))
    check("20 mm margins", all(abs(value - Mm(20)) < Mm(0.05) for value in (section.top_margin, section.bottom_margin, section.left_margin, section.right_margin)))
    check("table fits usable A4 width", sum(column.width for column in table.columns) <= section.page_width - section.left_margin - section.right_margin + Mm(0.1))
    all_paragraphs = paragraphs + [p for row in table.rows for cell in row.cells for p in cell.paragraphs]
    check("explicit CJK font on every run", all(run.element.rPr.find(qn("w:rFonts")).get(qn("w:eastAsia")) == "Microsoft YaHei" for p in all_paragraphs for run in p.runs))
    check("fenced code has exact two lines", paragraphs[-1].text == '<h1>我们的太空站</h1>\n<p>四个人，一起探索。</p>' and paragraphs[-1].style.name == "Teaching Code")
    check("blank lines did not become empty Word paragraphs", not any(p.text == "" for p in paragraphs))
    check("no explicit page break inserted", not doc.element.body.findall('.//' + qn("w:br")) or all(node.get(qn("w:type")) != "page" for node in doc.element.body.findall('.//' + qn("w:br"))))
    check("no tool path/debug content in teacher body", all(str(ROOT) not in p.text and "selftest-results" not in p.text for p in all_paragraphs))
    check("Markdown source was not modified", hashlib.sha256(FIXTURE.read_bytes()).hexdigest() == before)
    old_output = hashlib.sha256(output.read_bytes()).hexdigest()
    rejects("existing output rejected", lambda: converter.build(FIXTURE, output))
    check("existing DOCX remained byte-identical", hashlib.sha256(output.read_bytes()).hexdigest() == old_output)
    rejects("output escape rejected before writing", lambda: converter.safe_output(ROOT.parent / "outside-must-not-exist.docx"))
    rejects("empty Markdown rejected", lambda: converter.parse_markdown("\n\n"))
    rejects("malformed table rejected rather than dropping a cell", lambda: converter.parse_markdown("|甲|乙|\n|---|---|\n|只有一格|"))
    rejects("unclosed code fence rejected", lambda: converter.parse_markdown("```html\n<p>不完整</p>"))
    inline_spans = converter.inline("**粗体** / *斜体* / ***同时*** / `CAMP_A_B` / A_B_C")
    check("combined emphasis and identifier preservation", any(s.text == "同时" and s.bold and s.italic for s in inline_spans) and "".join(s.text for s in inline_spans) == "粗体 / 斜体 / 同时 / CAMP_A_B / A_B_C")
    tampered = Document(str(output))
    tampered.paragraphs[1].runs[0].text = "模拟丢失文字"
    tampered_output = output_dir / "tampered-detection-only.docx"
    tampered.save(str(tampered_output))
    rejects("reopen validation catches changed body text", lambda: converter.verify_document(tampered_output, converter.parse_markdown(source)), converter.ValidationError)
    report = {"status": "passed", "assertions": len(checks), "checks": checks, "fixture_docx": str(output), "conversion_summary": summary}
    (output_dir / "report.json").write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(json.dumps({"status": "passed", "assertions": len(checks), "report": str(output_dir / "report.json")}, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(run())
