#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""把 book-spec.json 渲染成交付物：剧本合集.docx + 剧集索引.xlsx。

用法：
  python render.py --spec work/book-spec.json --docx 剧本合集.docx --xlsx 剧集索引.xlsx

依赖：python-docx、openpyxl（DSH 自带运行时里都有）。
"""

import argparse
import json
import os
import sys
from datetime import date

from docx import Document
from docx.enum.section import WD_SECTION
from docx.enum.table import WD_TABLE_ALIGNMENT
from docx.enum.text import WD_ALIGN_PARAGRAPH, WD_BREAK
from docx.oxml.ns import qn
from docx.shared import Cm, Pt
from openpyxl import Workbook
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.utils import get_column_letter

EAST_ASIA = "宋体"
EAST_ASIA_HEAD = "黑体"


def set_run_font(run, size=None, bold=None, name=EAST_ASIA):
    run.font.name = name
    if size:
        run.font.size = Pt(size)
    if bold is not None:
        run.bold = bold
    rpr = run._element.get_or_add_rPr()
    rfonts = rpr.find(qn("w:rFonts"))
    if rfonts is None:
        rfonts = rpr.makeelement(qn("w:rFonts"), {})
        rpr.append(rfonts)
    rfonts.set(qn("w:eastAsia"), name)


def set_style_font(doc, style_name, size, name=EAST_ASIA, bold=None):
    try:
        style = doc.styles[style_name]
    except KeyError:
        return
    style.font.name = name
    style.font.size = Pt(size)
    if bold is not None:
        style.font.bold = bold
    rpr = style.element.get_or_add_rPr()
    rfonts = rpr.find(qn("w:rFonts"))
    if rfonts is None:
        rfonts = rpr.makeelement(qn("w:rFonts"), {})
        rpr.append(rfonts)
    rfonts.set(qn("w:eastAsia"), name)


def add_paragraph(doc, text, size=10.5, bold=False, align=None, space_after=0, first_indent=None, line=None):
    paragraph = doc.add_paragraph()
    if align is not None:
        paragraph.alignment = align
    paragraph.paragraph_format.space_after = Pt(space_after)
    paragraph.paragraph_format.space_before = Pt(0)
    if line:
        paragraph.paragraph_format.line_spacing = line
    if first_indent:
        paragraph.paragraph_format.first_line_indent = Cm(first_indent)
    run = paragraph.add_run(text)
    set_run_font(run, size=size, bold=bold)
    return paragraph


def add_heading(doc, text, size=16, align=None, space_before=12, space_after=10):
    paragraph = doc.add_paragraph()
    if align is not None:
        paragraph.alignment = align
    paragraph.paragraph_format.space_before = Pt(space_before)
    paragraph.paragraph_format.space_after = Pt(space_after)
    paragraph.paragraph_format.keep_with_next = True
    run = paragraph.add_run(text)
    set_run_font(run, size=size, bold=True, name=EAST_ASIA_HEAD)
    return paragraph


def add_table(doc, headers, rows, widths=None):
    table = doc.add_table(rows=1, cols=len(headers))
    table.style = "Table Grid"
    table.alignment = WD_TABLE_ALIGNMENT.CENTER
    header_cells = table.rows[0].cells
    for index, text in enumerate(headers):
        header_cells[index].text = ""
        paragraph = header_cells[index].paragraphs[0]
        paragraph.alignment = WD_ALIGN_PARAGRAPH.CENTER
        run = paragraph.add_run(str(text))
        set_run_font(run, size=9, bold=True, name=EAST_ASIA_HEAD)
    for row in rows:
        cells = table.add_row().cells
        for index, value in enumerate(row):
            cells[index].text = ""
            paragraph = cells[index].paragraphs[0]
            run = paragraph.add_run(str(value if value is not None else ""))
            set_run_font(run, size=9)
    if widths:
        for row in table.rows:
            for index, width in enumerate(widths):
                if index < len(row.cells):
                    row.cells[index].width = Cm(width)
    return table


def build_docx(spec, out_path):
    doc = Document()
    section = doc.sections[0]
    section.page_height = Cm(29.7)
    section.page_width = Cm(21.0)
    section.left_margin = Cm(2.6)
    section.right_margin = Cm(2.6)
    section.top_margin = Cm(2.4)
    section.bottom_margin = Cm(2.4)

    set_style_font(doc, "Normal", 10.5)
    set_style_font(doc, "Heading 1", 16, name=EAST_ASIA_HEAD, bold=True)
    set_style_font(doc, "Heading 2", 13, name=EAST_ASIA_HEAD, bold=True)

    total = len(spec.get("episodes", []))
    # 封面
    for _ in range(4):
        add_paragraph(doc, "", space_after=0)
    add_paragraph(doc, spec.get("name") or "未命名剧集", size=28, bold=True, align=WD_ALIGN_PARAGRAPH.CENTER, space_after=18)
    add_paragraph(doc, "还原剧本合集", size=15, align=WD_ALIGN_PARAGRAPH.CENTER, space_after=6)
    add_paragraph(doc, "共 %d 集" % total, size=11, align=WD_ALIGN_PARAGRAPH.CENTER, space_after=6)
    add_paragraph(
        doc,
        "生成日期：%s" % (spec.get("generatedAt") or date.today().isoformat()),
        size=10.5,
        align=WD_ALIGN_PARAGRAPH.CENTER,
        space_after=0,
    )
    doc.add_paragraph().add_run().add_break(WD_BREAK.PAGE)

    # 剧情简介
    add_heading(doc, "剧情简介", size=16, align=WD_ALIGN_PARAGRAPH.CENTER)
    logline = spec.get("logline") or ""
    synopsis = spec.get("synopsis") or ""
    if logline:
        add_paragraph(doc, "一句话：%s" % logline, size=10.5, space_after=6, first_indent=0.74)
    if synopsis:
        for block in str(synopsis).split("\n"):
            if block.strip():
                add_paragraph(doc, block.strip(), size=10.5, space_after=6, first_indent=0.74, line=1.4)
    else:
        add_paragraph(
            doc,
            "本合集由原视频逐集还原：台词取自语音转写，场次头带时间码，画面信息取自按镜头切换抽出的关键帧。",
            size=10.5,
            space_after=6,
            first_indent=0.74,
            line=1.4,
        )

    # 人物表
    add_heading(doc, "人物表", size=16, align=WD_ALIGN_PARAGRAPH.CENTER)
    cast = spec.get("cast") or []
    if cast:
        add_table(doc, ["人物", "设定与外形"], [[item.get("name", ""), item.get("note", "")] for item in cast], widths=[3.2, 12.0])
    else:
        add_paragraph(doc, "（待补：可在导出时通过 meta.cast 写入）", size=10.5, align=WD_ALIGN_PARAGRAPH.CENTER)

    # 分集目录
    add_heading(doc, "分集目录", size=16, align=WD_ALIGN_PARAGRAPH.CENTER)
    rows = []
    for episode in spec.get("episodes", []):
        rows.append([
            "第%d集" % episode.get("no", 0),
            episode.get("title", ""),
            "%d 场" % episode.get("scenes", 0),
            "%d 字" % episode.get("lineChars", 0),
            (episode.get("summary") or "").replace("\n", " "),
        ])
    if rows:
        add_table(doc, ["集数", "集名", "场次", "台词量", "本集梗概"], rows, widths=[2.2, 3.4, 1.6, 1.8, 8.4])

    # 正文
    doc.add_paragraph().add_run().add_break(WD_BREAK.PAGE)
    add_heading(doc, "正文", size=18, align=WD_ALIGN_PARAGRAPH.CENTER, space_before=0)
    episodes = spec.get("episodes", [])
    for index, episode in enumerate(episodes):
        if index:
            doc.add_paragraph().add_run().add_break(WD_BREAK.PAGE)
        title = "第%d集　%s" % (episode.get("no", 0), episode.get("title", ""))
        add_heading(doc, title, size=14, align=WD_ALIGN_PARAGRAPH.CENTER, space_before=0, space_after=8)
        for line in str(episode.get("text") or "").splitlines():
            text = line.rstrip()
            if not text.strip():
                continue
            add_paragraph(doc, text, size=10.5, space_after=2, line=1.35)

    os.makedirs(os.path.dirname(os.path.abspath(out_path)) or ".", exist_ok=True)
    doc.save(out_path)
    return out_path


HEADER_FILL = PatternFill("solid", fgColor="DDEBF7")
THIN = Side(style="thin", color="B4B4B4")
BORDER = Border(left=THIN, right=THIN, top=THIN, bottom=THIN)


def style_sheet(worksheet, headers, rows, widths):
    worksheet.append(headers)
    for index, _ in enumerate(headers, start=1):
        cell = worksheet.cell(row=1, column=index)
        cell.font = Font(bold=True, name=EAST_ASIA_HEAD, size=10)
        cell.fill = HEADER_FILL
        cell.alignment = Alignment(horizontal="center", vertical="center", wrap_text=True)
        cell.border = BORDER
    for row in rows:
        worksheet.append(row)
    for row in worksheet.iter_rows(min_row=2, max_row=worksheet.max_row, max_col=len(headers)):
        for cell in row:
            cell.font = Font(name=EAST_ASIA, size=10)
            cell.alignment = Alignment(vertical="top", wrap_text=True)
            cell.border = BORDER
    for index, width in enumerate(widths, start=1):
        worksheet.column_dimensions[get_column_letter(index)].width = width
    worksheet.freeze_panes = "A2"
    if worksheet.max_row >= 1:
        worksheet.auto_filter.ref = "A1:%s%d" % (get_column_letter(len(headers)), worksheet.max_row)


def build_xlsx(spec, out_path):
    book = Workbook()
    sheet = book.active
    sheet.title = "剧集索引"
    headers = ["集数", "集名", "场次数", "场景", "出场人物", "本集梗概", "结尾钩子", "台词字数"]
    rows = []
    for episode in spec.get("episodes", []):
        rows.append([
            "第%d集" % episode.get("no", 0),
            episode.get("title", ""),
            episode.get("scenes", 0),
            "、".join(episode.get("places") or []),
            "、".join(episode.get("people") or []),
            episode.get("summary", ""),
            episode.get("hook", ""),
            episode.get("lineChars", 0),
        ])
    style_sheet(sheet, headers, rows, [8, 14, 8, 26, 22, 32, 26, 9])

    lines = book.create_sheet("全部台词")
    line_headers = ["集数", "场次", "时间码", "人物", "类型", "台词"]
    line_rows = []
    for row in spec.get("lines", []):
        kind = row.get("kind") or "line"
        label = {"os": "内心独白", "vo": "画外音"}.get(kind, "台词")
        line_rows.append([
            "第%d集" % row.get("ep", 0),
            row.get("scene", ""),
            row.get("time", ""),
            row.get("speaker", ""),
            label,
            row.get("text", ""),
        ])
    style_sheet(lines, line_headers, line_rows, [8, 10, 24, 14, 10, 60])

    os.makedirs(os.path.dirname(os.path.abspath(out_path)) or ".", exist_ok=True)
    book.save(out_path)
    return out_path


def main():
    parser = argparse.ArgumentParser(description="渲染剧本合集 docx 与剧集索引 xlsx")
    parser.add_argument("--spec", required=True)
    parser.add_argument("--docx", required=True)
    parser.add_argument("--xlsx", required=True)
    args = parser.parse_args()

    if not os.path.isfile(args.spec):
        raise SystemExit("找不到 spec：%s" % args.spec)
    with open(args.spec, "r", encoding="utf-8") as handle:
        spec = json.load(handle)

    build_docx(spec, args.docx)
    build_xlsx(spec, args.xlsx)
    print(json.dumps({"ok": True, "docx": args.docx, "xlsx": args.xlsx, "episodes": len(spec.get("episodes", []))}, ensure_ascii=False))


if __name__ == "__main__":
    main()
