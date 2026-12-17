#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""把 book-spec.json 渲染成剧本合集.docx（唯一交付物）。

用法：
  python render.py --spec work/book-spec.json --docx 剧本合集.docx

依赖：python-docx。
"""

import argparse
import json
import os
import re
import sys
from datetime import date

from docx import Document
from docx.enum.table import WD_TABLE_ALIGNMENT
from docx.enum.text import WD_ALIGN_PARAGRAPH, WD_BREAK
from docx.oxml.ns import qn
from docx.shared import Cm, Pt

EAST_ASIA = "宋体"
EAST_ASIA_HEAD = "黑体"
SCENE_HEAD = re.compile(r"^\d+-\d+\u3000")
ACTION_LINE = re.compile(r"^△ ")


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


def add_section_title(doc, text, size=16, space_before=14, space_after=10):
    paragraph = doc.add_paragraph()
    paragraph.alignment = WD_ALIGN_PARAGRAPH.CENTER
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


def page_break(doc):
    doc.add_paragraph().add_run().add_break(WD_BREAK.PAGE)


def docx_body_line(line):
    """正文行在 docx 里的排法：场次头用半角空格，动作行缩进两个空格。"""
    if SCENE_HEAD.match(line):
        return line.replace("\u3000", " ")
    if ACTION_LINE.match(line):
        return "  " + line
    return line


def meta_line(spec):
    parts = []
    if spec.get("genre"):
        parts.append("类型：%s" % spec["genre"])
    parts.append("总集数：%d" % spec.get("episodeCount", 0))
    parts.append("总时长：%s" % (spec.get("duration") or "—"))
    return " ｜ ".join(parts)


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

    episodes = spec.get("episodes", [])

    # 封面
    for _ in range(3):
        add_paragraph(doc, "", space_after=0)
    add_paragraph(doc, "《%s》" % (spec.get("name") or "未命名剧集"), size=26, bold=True, align=WD_ALIGN_PARAGRAPH.CENTER, space_after=16)
    add_paragraph(doc, "全 %d 集 分集剧本" % len(episodes), size=15, align=WD_ALIGN_PARAGRAPH.CENTER, space_after=8)
    add_paragraph(
        doc,
        "（画面关键帧识别人物·场景·动作 ＋ 语音转写台词，逐集对齐还原）",
        size=10.5,
        align=WD_ALIGN_PARAGRAPH.CENTER,
        space_after=8,
    )
    add_paragraph(doc, meta_line(spec), size=10.5, align=WD_ALIGN_PARAGRAPH.CENTER, space_after=8)
    add_paragraph(doc, "生成时间：%s" % (spec.get("generatedAt") or date.today().isoformat()), size=10.5, align=WD_ALIGN_PARAGRAPH.CENTER, space_after=0)

    # 剧情简介
    add_section_title(doc, "剧情简介")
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

    # 主要人物
    add_section_title(doc, "主要人物")
    cast = spec.get("cast") or []
    if cast:
        add_table(
            doc,
            ["人物", "出场集数", "首次出场", "末次出场"],
            [[item.get("name", ""), item.get("episodes", 0), "第%d集" % item.get("first", 0), "第%d集" % item.get("last", 0)] for item in cast],
            widths=[5.0, 3.2, 3.2, 3.2],
        )
    else:
        add_paragraph(doc, "（待补：先写完分集剧本，人物表按出场自动统计）", size=10.5, align=WD_ALIGN_PARAGRAPH.CENTER)

    # 分集目录
    add_section_title(doc, "分集目录")
    for episode in episodes:
        summary = (episode.get("summary") or "").replace("\n", " ")
        add_paragraph(doc, "第%d集 %s — %s" % (episode.get("no", 0), episode.get("title", ""), summary), size=10.5, space_after=3, line=1.3)

    # 正文
    page_break(doc)
    for index, episode in enumerate(episodes):
        if index:
            page_break(doc)
        paragraph = doc.add_paragraph()
        paragraph.alignment = WD_ALIGN_PARAGRAPH.CENTER
        paragraph.paragraph_format.space_before = Pt(0)
        paragraph.paragraph_format.space_after = Pt(8)
        run = paragraph.add_run("第%d集 %s" % (episode.get("no", 0), episode.get("title", "")))
        set_run_font(run, size=14, bold=True, name=EAST_ASIA_HEAD)
        for line in str(episode.get("text") or "").splitlines():
            text = line.rstrip()
            if not text.strip():
                continue
            if re.match(r"^第\d+集", text):
                continue
            add_paragraph(doc, docx_body_line(text), size=10.5, space_after=2, line=1.35)

    # 风险提示（原还原说明里的免责声明，现在放在合集最后一页）
    page_break(doc)
    add_section_title(doc, "风险提示", size=15, space_before=6, space_after=10)
    for line in [
        "本工具仅作为技术辅助工具提供。",
        "工具输出的字幕、文案、脚本内容的版权、合规性、真实性由使用者自行负责。",
        "使用本工具处理视频前，请确保你拥有对应视频的合法使用、转录权限，不得用于侵权、违法内容。",
        "本工具不保证识别准确率、结果无差错，因使用本工具产生的一切后果由使用者自行承担。",
        "详细条款见随附 LICENSE 的「补充风险说明」：本说明作为 MIT License 的补充，不替代、修改 MIT License 本身的条款。",
    ]:
        add_paragraph(doc, line, size=10.5, space_after=4, line=1.4)

    os.makedirs(os.path.dirname(os.path.abspath(out_path)) or ".", exist_ok=True)
    doc.save(out_path)
    return out_path


def main():
    parser = argparse.ArgumentParser(description="渲染剧本合集.docx")
    parser.add_argument("--spec", help="book-spec.json")
    parser.add_argument("--docx", help="剧本合集.docx 输出")
    args = parser.parse_args()

    if not (args.spec and args.docx):
        raise SystemExit("用法：python render.py --spec work/book-spec.json --docx 剧本合集.docx")
    if not os.path.isfile(args.spec):
        raise SystemExit("找不到 spec：%s" % args.spec)
    with open(args.spec, "r", encoding="utf-8") as handle:
        spec = json.load(handle)
    build_docx(spec, args.docx)
    done = {"docx": args.docx, "episodes": len(spec.get("episodes", []))}

    print(json.dumps({"ok": True, **done}, ensure_ascii=False))


if __name__ == "__main__":
    main()
