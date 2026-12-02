#!/usr/bin/env python3
"""Build an editable teaching-plan DOCX from Markdown; python-docx only.

Supported: ATX/setext headings, paragraphs, nested native bullet/numbered
lists, pipe tables, fenced code, bold/italic/inline code, Markdown escapes.
Other syntax is preserved as literal text. Never fetches links or images.
Output is restricted to this script's revision-packaging directory and may
not overwrite an existing file. The saved file is reopened and validated.
"""
from __future__ import annotations

import argparse
from dataclasses import dataclass, field
import json
from pathlib import Path
import re
import sys
import unicodedata

from docx import Document
from docx.enum.style import WD_STYLE_TYPE
from docx.enum.table import WD_CELL_VERTICAL_ALIGNMENT, WD_TABLE_ALIGNMENT
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.shared import Mm, Pt
from docx.table import Table
from docx.text.paragraph import Paragraph

ROOT = Path(__file__).resolve().parent
BODY_FONT = "Microsoft YaHei"
CODE_FONT = "Consolas"
HEADING_RE = re.compile(r"^ {0,3}(#{1,6})\s+(.*?)(?:\s+#+\s*)?$")
LIST_RE = re.compile(r"^( *)([-+*]|\d+[.)])\s+(.*)$")
FENCE_RE = re.compile(r"^ {0,3}(`{3,}|~{3,})(.*)$")
TABLE_RULE = re.compile(r"^:?-{3,}:?$")


class ConversionError(ValueError):
    pass


class ValidationError(RuntimeError):
    pass


@dataclass(frozen=True)
class Span:
    text: str
    bold: bool = False
    italic: bool = False
    code: bool = False


@dataclass
class Block:
    kind: str
    spans: list[Span] = field(default_factory=list)
    level: int = 0
    group: int = 0
    start: int = 1
    rows: list[list[list[Span]]] = field(default_factory=list)
    alignments: list[str] = field(default_factory=list)


def merge_spans(spans):
    merged = []
    for span in spans:
        if not span.text:
            continue
        if merged and (merged[-1].bold, merged[-1].italic, merged[-1].code) == (span.bold, span.italic, span.code):
            old = merged.pop()
            merged.append(Span(old.text + span.text, old.bold, old.italic, old.code))
        else:
            merged.append(span)
    return merged


def closing_marker(text, marker, start):
    position = start
    while True:
        position = text.find(marker, position)
        if position < 0:
            return -1
        slashes = 0
        before = position - 1
        while before >= 0 and text[before] == "\\":
            slashes += 1
            before -= 1
        if slashes % 2 == 0 and position > start and not text[position - 1].isspace():
            return position
        position += len(marker)


def inline(text, bold=False, italic=False):
    """Small lossless inline parser; unrecognised syntax remains literal."""
    spans = []
    position = 0
    escapable = r"\`*_{}[]()#+-.!|>~"
    while position < len(text):
        character = text[position]
        if character == "\\" and position + 1 < len(text) and text[position + 1] in escapable:
            spans.append(Span(text[position + 1], bold, italic))
            position += 2
            continue
        if character == "`":
            marker = re.match(r"`+", text[position:]).group(0)
            end = text.find(marker, position + len(marker))
            if end >= 0:
                spans.append(Span(text[position + len(marker):end], bold, italic, True))
                position = end + len(marker)
                continue
        matched = False
        for marker in ("***", "___", "**", "__", "*", "_"):
            if not text.startswith(marker, position):
                continue
            start = position + len(marker)
            if start >= len(text) or text[start].isspace():
                continue
            if marker.startswith("_") and position > 0 and text[position - 1].isalnum():
                continue  # Keep identifiers such as CAMP_SCREENS unchanged.
            end = closing_marker(text, marker, start)
            if end < 0:
                continue
            spans.extend(inline(text[start:end], bold or len(marker) >= 2, italic or len(marker) in (1, 3)))
            position = end + len(marker)
            matched = True
            break
        if not matched:
            spans.append(Span(character, bold, italic))
            position += 1
    return merge_spans(spans)


def table_cells(line):
    """Split pipes, respecting escaped pipes and inline code containing pipes."""
    text = line.strip()
    cells = []
    current = []
    code_marker = ""
    position = 0
    while position < len(text):
        character = text[position]
        if character == "\\" and position + 1 < len(text):
            current.extend(text[position:position + 2])
            position += 2
            continue
        if character == "`":
            marker = re.match(r"`+", text[position:]).group(0)
            if not code_marker:
                code_marker = marker
            elif code_marker == marker:
                code_marker = ""
            current.append(marker)
            position += len(marker)
            continue
        if character == "|" and not code_marker:
            cells.append("".join(current).strip())
            current = []
        else:
            current.append(character)
        position += 1
    cells.append("".join(current).strip())
    if text.startswith("|") and cells and cells[0] == "":
        cells.pop(0)
    if text.endswith("|") and cells and cells[-1] == "":
        cells.pop()
    return cells


def table_header(lines, index):
    if index + 1 >= len(lines) or "|" not in lines[index]:
        return None
    header = table_cells(lines[index])
    rule = table_cells(lines[index + 1])
    if len(header) != len(rule) or not rule or not all(TABLE_RULE.fullmatch(cell) for cell in rule):
        return None
    return header, rule


def parse_markdown(source):
    lines = source.replace("\r\n", "\n").replace("\r", "\n").split("\n")
    blocks = []
    index = 0
    list_stack = []
    next_group = 0
    while index < len(lines):
        line = lines[index]
        if not line.strip():
            index += 1
            continue  # Blank source lines never generate Word paragraphs or pages.
        fence = FENCE_RE.match(line)
        if fence:
            list_stack.clear()
            marker = fence.group(1)
            close = re.compile(r"^ {0,3}" + re.escape(marker[0]) + "{" + str(len(marker)) + r",}\s*$")
            content = []
            index += 1
            while index < len(lines) and not close.match(lines[index]):
                content.append(lines[index])
                index += 1
            if index >= len(lines):
                raise ConversionError("Unclosed Markdown code fence; no output was written.")
            blocks.append(Block("code", spans=[Span("\n".join(content), code=True)]))
            index += 1
            continue
        heading = HEADING_RE.match(line)
        if heading:
            list_stack.clear()
            blocks.append(Block("heading", spans=inline(heading.group(2)), level=len(heading.group(1))))
            index += 1
            continue
        if index + 1 < len(lines) and re.fullmatch(r" {0,3}(?:=+|-+)\s*", lines[index + 1]) and line.strip() and not LIST_RE.match(line):
            list_stack.clear()
            blocks.append(Block("heading", spans=inline(line.strip()), level=1 if lines[index + 1].strip().startswith("=") else 2))
            index += 2
            continue
        header = table_header(lines, index)
        if header:
            list_stack.clear()
            headings, rule = header
            rows = [[inline(value) for value in headings]]
            alignments = ["center" if cell.startswith(":") and cell.endswith(":") else "right" if cell.endswith(":") else "left" for cell in rule]
            index += 2
            while index < len(lines) and lines[index].strip() and "|" in lines[index]:
                values = table_cells(lines[index])
                if len(values) != len(headings):
                    raise ConversionError(f"Markdown table row {index + 1} has {len(values)} cells; expected {len(headings)}. Nothing is silently discarded.")
                rows.append([inline(value) for value in values])
                index += 1
            blocks.append(Block("table", rows=rows, alignments=alignments))
            continue
        item = LIST_RE.match(line)
        if item:
            indent = len(item.group(1))
            kind = "bullet" if item.group(2) in ("-", "+", "*") else "number"
            while list_stack and list_stack[-1][0] > indent:
                list_stack.pop()
            if list_stack and list_stack[-1][0] == indent and list_stack[-1][1] != kind:
                list_stack.pop()
            if not list_stack or list_stack[-1][0] != indent:
                next_group += 1
                start = int(re.match(r"\d+", item.group(2)).group(0)) if kind == "number" else 1
                if not 0 <= start <= 2147483647:
                    raise ConversionError("List start is outside the Word numbering range.")
                list_stack.append((indent, kind, next_group, start))
            level = len(list_stack) - 1
            if level > 8:
                raise ConversionError("Word supports at most nine list levels.")
            content = [item.group(3)]
            index += 1
            while index < len(lines) and lines[index].strip() and not LIST_RE.match(lines[index]):
                continuation = lines[index]
                if len(continuation) - len(continuation.lstrip(" ")) <= indent or HEADING_RE.match(continuation) or FENCE_RE.match(continuation) or table_header(lines, index):
                    break
                content.append(continuation.lstrip(" "))
                index += 1
            blocks.append(Block(kind, spans=inline("\n".join(content)), level=level, group=list_stack[-1][2], start=list_stack[-1][3]))
            continue
        list_stack.clear()
        content = [line.strip()]
        index += 1
        while index < len(lines) and lines[index].strip():
            if HEADING_RE.match(lines[index]) or LIST_RE.match(lines[index]) or FENCE_RE.match(lines[index]) or table_header(lines, index):
                break
            if index + 1 < len(lines) and re.fullmatch(r" {0,3}(?:=+|-+)\s*", lines[index + 1]):
                break
            content.append(lines[index].strip())
            index += 1
        blocks.append(Block("paragraph", spans=inline("\n".join(content))))
    if not blocks:
        raise ConversionError("Markdown input has no content.")
    return blocks


def set_fonts(font_object, rpr, latin=BODY_FONT, size=None):
    font_object.name = latin
    if size is not None:
        font_object.size = Pt(size)
    fonts = rpr.find(qn("w:rFonts"))
    if fonts is None:
        fonts = OxmlElement("w:rFonts")
        rpr.insert(0, fonts)
    for attribute in ("ascii", "hAnsi", "cs"):
        fonts.set(qn(f"w:{attribute}"), latin)
    fonts.set(qn("w:eastAsia"), BODY_FONT)


def configure_document(document):
    section = document.sections[0]
    section.page_width, section.page_height = Mm(210), Mm(297)
    section.top_margin = section.bottom_margin = section.left_margin = section.right_margin = Mm(20)
    section.header_distance = section.footer_distance = Mm(8)
    normal = document.styles["Normal"]
    set_fonts(normal.font, normal.element.get_or_add_rPr(), size=11)
    normal.paragraph_format.line_spacing = 1.15
    normal.paragraph_format.space_after = Pt(6)
    normal.paragraph_format.widow_control = True
    for level, size in enumerate((18, 15, 13, 12, 11.5, 11), start=1):
        style = document.styles[f"Heading {level}"]
        set_fonts(style.font, style.element.get_or_add_rPr(), size=size)
        style.font.bold = True
        style.paragraph_format.space_before = Pt(10 if level < 3 else 7)
        style.paragraph_format.space_after = Pt(5)
        style.paragraph_format.keep_with_next = True
        style.paragraph_format.page_break_before = False
    for name, font, size in (("Teaching List", BODY_FONT, 11), ("Teaching Code", CODE_FONT, 9.5), ("Teaching Table", BODY_FONT, 9.5)):
        style = document.styles.add_style(name, WD_STYLE_TYPE.PARAGRAPH)
        style.base_style = normal
        set_fonts(style.font, style.element.get_or_add_rPr(), latin=font, size=size)
        style.paragraph_format.space_after = Pt(4)
        style.paragraph_format.keep_together = False
        style.paragraph_format.keep_with_next = False
    document.styles["Teaching Table"].paragraph_format.line_spacing = 1.1
    document.styles["Teaching Code"].paragraph_format.line_spacing = 1.05
    document.core_properties.title = ""
    document.core_properties.subject = ""
    document.core_properties.author = ""
    document.core_properties.last_modified_by = ""
    document.core_properties.comments = ""


def add_spans(paragraph, spans, header=False):
    for span in spans:
        run = paragraph.add_run(span.text)
        run.bold = span.bold or header
        run.italic = span.italic
        set_fonts(run.font, run.element.get_or_add_rPr(), latin=CODE_FONT if span.code else BODY_FONT)


class Numbering:
    def __init__(self, document):
        self.root = document.part.numbering_part.element
        self.abstracts = {}
        self.groups = {}
        self.next_abstract = max((int(element.get(qn("w:abstractNumId"))) for element in self.root.findall(qn("w:abstractNum"))), default=-1) + 1
        self.next_num = max((int(element.get(qn("w:numId"))) for element in self.root.findall(qn("w:num"))), default=0) + 1

    def abstract(self, kind):
        if kind in self.abstracts:
            return self.abstracts[kind]
        identifier = self.next_abstract
        self.next_abstract += 1
        abstract = OxmlElement("w:abstractNum")
        abstract.set(qn("w:abstractNumId"), str(identifier))
        multi = OxmlElement("w:multiLevelType")
        multi.set(qn("w:val"), "multilevel")
        abstract.append(multi)
        for level in range(9):
            element = OxmlElement("w:lvl")
            element.set(qn("w:ilvl"), str(level))
            for tag, value in (("start", "1"), ("numFmt", "bullet" if kind == "bullet" else "decimal"), ("suff", "tab"), ("lvlText", ("•", "◦", "▪")[level % 3] if kind == "bullet" else f"%{level + 1}."), ("lvlJc", "left")):
                node = OxmlElement(f"w:{tag}")
                node.set(qn("w:val"), value)
                element.append(node)
            ppr = OxmlElement("w:pPr")
            tabs = OxmlElement("w:tabs")
            tab = OxmlElement("w:tab")
            tab.set(qn("w:val"), "num")
            tab.set(qn("w:pos"), str(360 * (level + 1)))
            tabs.append(tab)
            ppr.append(tabs)
            indent = OxmlElement("w:ind")
            indent.set(qn("w:left"), str(360 * (level + 1)))
            indent.set(qn("w:hanging"), "240")
            ppr.append(indent)
            element.append(ppr)
            rpr = OxmlElement("w:rPr")
            fonts = OxmlElement("w:rFonts")
            for attribute in ("ascii", "hAnsi", "eastAsia"):
                fonts.set(qn(f"w:{attribute}"), BODY_FONT)
            rpr.append(fonts)
            element.append(rpr)
            abstract.append(element)
        first_num = self.root.find(qn("w:num"))
        if first_num is None:
            self.root.append(abstract)
        else:
            first_num.addprevious(abstract)
        self.abstracts[kind] = identifier
        return identifier

    def apply(self, paragraph, block):
        if block.group not in self.groups:
            identifier = self.next_num
            self.next_num += 1
            num = OxmlElement("w:num")
            num.set(qn("w:numId"), str(identifier))
            abstract = OxmlElement("w:abstractNumId")
            abstract.set(qn("w:val"), str(self.abstract(block.kind)))
            num.append(abstract)
            override = OxmlElement("w:lvlOverride")
            override.set(qn("w:ilvl"), str(block.level))
            start = OxmlElement("w:startOverride")
            start.set(qn("w:val"), str(block.start))
            override.append(start)
            num.append(override)
            self.root.append(num)
            self.groups[block.group] = identifier
        properties = paragraph._p.get_or_add_pPr().get_or_add_numPr()
        properties.get_or_add_ilvl().val = block.level
        properties.get_or_add_numId().val = self.groups[block.group]


def text_width(text):
    return sum(2 if unicodedata.east_asian_width(character) in ("W", "F") else 1 for character in text)


def add_table(document, block):
    table = document.add_table(rows=len(block.rows), cols=len(block.rows[0]))
    table.style = "Table Grid"
    table.alignment = WD_TABLE_ALIGNMENT.CENTER
    table.autofit = False
    section = document.sections[-1]
    available = int(section.page_width - section.left_margin - section.right_margin)
    weights = [max(8, min(42, max(text_width("".join(span.text for span in row[column])) for row in block.rows))) for column in range(len(block.rows[0]))]
    widths = [int(available * weight / sum(weights)) for weight in weights]
    widths[-1] += available - sum(widths)
    for column, width in zip(table.columns, widths):
        column.width = width
    width_property = table._tbl.tblPr.find(qn("w:tblW"))
    width_property.set(qn("w:type"), "dxa")
    width_property.set(qn("w:w"), str(round(available / 635)))
    for row_index, row_data in enumerate(block.rows):
        row = table.rows[row_index]
        trpr = row._tr.get_or_add_trPr()
        for node in list(trpr.findall(qn("w:cantSplit"))):
            trpr.remove(node)  # Rows remain free to split across pages.
        if row_index == 0:
            repeat = OxmlElement("w:tblHeader")
            repeat.set(qn("w:val"), "true")
            trpr.append(repeat)
        for column, spans in enumerate(row_data):
            cell = row.cells[column]
            cell.width = widths[column]
            cell.vertical_alignment = WD_CELL_VERTICAL_ALIGNMENT.TOP
            paragraph = cell.paragraphs[0]
            paragraph.style = "Teaching Table"
            paragraph.alignment = {"left": WD_ALIGN_PARAGRAPH.LEFT, "center": WD_ALIGN_PARAGRAPH.CENTER, "right": WD_ALIGN_PARAGRAPH.RIGHT}[block.alignments[column]]
            add_spans(paragraph, spans, header=row_index == 0)
    return table


def create_document(blocks):
    document = Document()
    configure_document(document)
    numbering = Numbering(document)
    for block in blocks:
        if block.kind == "table":
            add_table(document, block)
            continue
        style = f"Heading {block.level}" if block.kind == "heading" else "Teaching List" if block.kind in ("bullet", "number") else "Teaching Code" if block.kind == "code" else "Normal"
        paragraph = document.add_paragraph(style=style)
        add_spans(paragraph, block.spans, header=block.kind == "heading")
        if block.kind in ("bullet", "number"):
            numbering.apply(paragraph, block)
    return document


def require(condition, message):
    if not condition:
        raise ValidationError(message)


def validate_spans(paragraph, spans, context, header=False):
    expected_text = "".join(span.text for span in spans)
    require(paragraph.text == expected_text, f"Text differs after reopening: {context}")
    expected = merge_spans([Span(span.text, span.bold or header, span.italic, span.code) for span in spans])
    actual = []
    for run in paragraph.runs:
        fonts = run.element.rPr.find(qn("w:rFonts")) if run.element.rPr is not None else None
        require(fonts is not None and fonts.get(qn("w:eastAsia")) == BODY_FONT, f"Missing CJK font: {context}")
        actual.append(Span(run.text, bool(run.bold), bool(run.italic), run.font.name == CODE_FONT))
    require(merge_spans(actual) == expected, f"Inline formatting differs: {context}")


def verify_document(output, blocks):
    document = Document(str(output))
    require(len(document.sections) == 1, "Unexpected section count.")
    for section in document.sections:
        require(abs(section.page_width - Mm(210)) < Mm(0.05) and abs(section.page_height - Mm(297)) < Mm(0.05), "Document is not A4.")
        for margin in (section.top_margin, section.bottom_margin, section.left_margin, section.right_margin):
            require(abs(margin - Mm(20)) < Mm(0.05), "Unexpected page margin.")
    actual_blocks = list(document.iter_inner_content())
    require(len(actual_blocks) == len(blocks), "Paragraph/table block count differs after reopening.")
    numbering = document.part.numbering_part.element
    abstract_lookup = {int(node.get(qn("w:abstractNumId"))): node for node in numbering.findall(qn("w:abstractNum"))}
    num_lookup = {int(node.get(qn("w:numId"))): node for node in numbering.findall(qn("w:num"))}
    groups = {}
    for index, (block, actual) in enumerate(zip(blocks, actual_blocks), start=1):
        context = f"block {index} ({block.kind})"
        if block.kind == "table":
            require(isinstance(actual, Table), f"Expected native table: {context}")
            require(len(actual.rows) == len(block.rows) and len(actual.columns) == len(block.rows[0]), f"Table dimensions differ: {context}")
            header = actual.rows[0]._tr.get_or_add_trPr().find(qn("w:tblHeader"))
            require(header is not None and header.get(qn("w:val")) in ("1", "true", "on"), f"Table header does not repeat: {context}")
            section = document.sections[0]
            require(sum(column.width for column in actual.columns) <= section.page_width - section.left_margin - section.right_margin + Mm(0.1), f"Table is wider than A4 content: {context}")
            require(actual.autofit is False, f"Unexpected table autofit: {context}")
            for row_index, row in enumerate(actual.rows):
                require(row._tr.get_or_add_trPr().find(qn("w:cantSplit")) is None, f"Table row cannot split: {context}")
                for column, cell in enumerate(row.cells):
                    require(len(cell.paragraphs) == 1, f"Unexpected extra cell paragraph: {context}")
                    validate_spans(cell.paragraphs[0], block.rows[row_index][column], f"{context}, row {row_index + 1}, cell {column + 1}", header=row_index == 0)
        else:
            require(isinstance(actual, Paragraph), f"Expected native paragraph: {context}")
            validate_spans(actual, block.spans, context, header=block.kind == "heading")
            expected_style = f"Heading {block.level}" if block.kind == "heading" else "Teaching List" if block.kind in ("bullet", "number") else "Teaching Code" if block.kind == "code" else "Normal"
            require(actual.style.name == expected_style, f"Paragraph style differs: {context}")
            if block.kind in ("bullet", "number"):
                properties = actual._p.get_or_add_pPr().numPr
                require(properties is not None and properties.ilvl.val == block.level, f"Missing native list properties: {context}")
                num_id = properties.numId.val
                if block.group in groups:
                    require(groups[block.group] == num_id, f"List sequence was interrupted: {context}")
                else:
                    groups[block.group] = num_id
                num = num_lookup[num_id]
                override = next((node for node in num.findall(qn("w:lvlOverride")) if int(node.get(qn("w:ilvl"))) == block.level), None)
                require(override is not None and int(override.find(qn("w:startOverride")).get(qn("w:val"))) == block.start, f"List start differs: {context}")
                abstract = abstract_lookup[int(num.find(qn("w:abstractNumId")).get(qn("w:val")))]
                level = next(node for node in abstract.findall(qn("w:lvl")) if int(node.get(qn("w:ilvl"))) == block.level)
                require(level.find(qn("w:numFmt")).get(qn("w:val")) == ("bullet" if block.kind == "bullet" else "decimal"), f"List format differs: {context}")
    return {
        "sections": len(document.sections), "blocks": len(blocks),
        "headings": sum(block.kind == "heading" for block in blocks),
        "paragraphs": len(document.paragraphs), "tables": len(document.tables),
        "bullet_items": sum(block.kind == "bullet" for block in blocks),
        "numbered_items": sum(block.kind == "number" for block in blocks),
        "validated_inline_spans": sum(len(block.spans) if block.kind != "table" else sum(len(cell) for row in block.rows for cell in row) for block in blocks),
        "reopened_content_and_structure": "passed",
    }


def safe_output(value):
    output = Path(value).resolve()
    if output.suffix.lower() != ".docx":
        raise ConversionError("--output must end in .docx.")
    if not output.is_relative_to(ROOT):
        raise ConversionError("--output must stay inside revision-packaging/.")
    if output.exists():
        raise ConversionError("Output already exists. Choose a new DOCX filename; existing documents are never overwritten.")
    return output


def build(input_path, output_path):
    source = Path(input_path).resolve()
    if source.suffix.lower() not in (".md", ".markdown") or not source.is_file():
        raise ConversionError("--input must be an existing UTF-8 Markdown file.")
    output = safe_output(output_path)
    blocks = parse_markdown(source.read_text(encoding="utf-8-sig"))
    document = create_document(blocks)
    output.parent.mkdir(parents=True, exist_ok=True)
    # Exclusive creation avoids replacing a DOCX created concurrently.
    with output.open("xb") as destination:
        document.save(destination)
    summary = verify_document(output, blocks)
    return {"status": "passed", "output": str(output), "bytes": output.stat().st_size, **summary}


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--input", required=True, help="UTF-8 Markdown input; never modified")
    parser.add_argument("--output", required=True, help="New .docx path inside revision-packaging/")
    arguments = parser.parse_args(argv)
    try:
        summary = build(arguments.input, arguments.output)
    except ValidationError as error:
        print(json.dumps({"status": "validation-error", "error": str(error)}, ensure_ascii=False), file=sys.stderr)
        return 2
    except (ConversionError, OSError, UnicodeError, ValueError) as error:
        print(json.dumps({"status": "error", "error": str(error)}, ensure_ascii=False), file=sys.stderr)
        return 1
    print(json.dumps(summary, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
