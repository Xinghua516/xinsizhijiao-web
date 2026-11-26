# -*- coding: utf-8 -*-
"""新思智教 · 教学数据收集模板（空模板 + 少量示例行）"""
from pathlib import Path
import openpyxl

from openpyxl import Workbook
from openpyxl.styles import Font, PatternFill, Alignment, Border, Side
from openpyxl.worksheet.datavalidation import DataValidation
from openpyxl.comments import Comment
from datetime import date


def xl_color(css_hex: str) -> str:
    value = css_hex.removeprefix("#").upper()
    if len(value) != 6:
        raise ValueError(f"Expected #RRGGBB, got: {css_hex}")
    return "FF" + value


XL_RED      = xl_color("#C0392B")   # 思政红 主色
XL_RED_DARK = xl_color("#96281B")
XL_LIGHT    = xl_color("#FBE9E7")   # 浅红底（输入区）
XL_EXAMPLE  = xl_color("#FFF6E5")   # 浅黄底（示例行）
XL_BORDER   = xl_color("#E0C4BF")
XL_WHITE    = xl_color("#FFFFFF")
XL_DARK     = xl_color("#333333")
XL_MUTED    = xl_color("#8A7B78")
XL_GREEN    = xl_color("#548235")
XL_YELLOWBG = xl_color("#FFF2CC")

thin = Side(style="thin", color=XL_BORDER)
BORDER = Border(left=thin, right=thin, top=thin, bottom=thin)

wb = Workbook()
wb.properties.title = "新思智教-教学数据收集模板"


def style_header(ws, row, headers, color=XL_RED):
    for c, h in enumerate(headers, 1):
        cell = ws.cell(row=row, column=c, value=h)
        cell.fill = PatternFill("solid", fgColor=color)
        cell.font = Font(bold=True, color=XL_WHITE, size=10)
        cell.alignment = Alignment(horizontal="center", vertical="center", wrap_text=True)
        cell.border = BORDER


def style_data_range(ws, r1, r2, ncol):
    for r in range(r1, r2 + 1):
        for c in range(1, ncol + 1):
            cell = ws.cell(row=r, column=c)
            cell.border = BORDER
            cell.font = Font(size=10, color=XL_DARK)
            cell.alignment = Alignment(vertical="center", wrap_text=True)
            if r <= EXAMPLE_END.get(ws.title, 0):
                cell.fill = PatternFill("solid", fgColor=XL_EXAMPLE)
            else:
                cell.fill = PatternFill("solid", fgColor=XL_LIGHT if c % 2 else XL_WHITE)


def add_dv(ws, col_letter, options, r1, r2):
    dv = DataValidation(type="list", formula1='"' + ",".join(options) + '"', allow_blank=True)
    dv.error = "请从下拉列表中选择"
    dv.errorTitle = "输入无效"
    ws.add_data_validation(dv)
    dv.add(f"{col_letter}{r1}:{col_letter}{r2}")


EXAMPLE_END = {}

# ---------- 1. 填写说明 ----------
ws = wb.active
ws.title = "填写说明"
ws.sheet_properties.tabColor = XL_RED
ws.merge_cells("A1:F1")
t = ws["A1"]
t.value = "新思智教 · 教学数据收集模板"
t.fill = PatternFill("solid", fgColor=XL_RED)
t.font = Font(bold=True, color=XL_WHITE, size=16)
t.alignment = Alignment(horizontal="center", vertical="center")
ws.row_dimensions[1].height = 40

notes = [
    ("", ""),
    ("填写人", "王老师（马克思主义学院）"),
    ("用途", "把真实教学数据导入云端智能体，让原先的演示按钮变成真实功能：班级与考勤点名、教学日历编排、学情画像统计、题库与AI组卷。"),
    ("", ""),
    ("填写规则", ""),
    ("1", "每个工作表第 2 行为【示例行】，底色为浅黄，仅演示格式；第 3 行起为您填写区。示例行可删除。"),
    ("2", "带下拉箭头的列请从下拉选项中选择，不要手动输入（如班级、题型、难度、状态等）。"),
    ("3", "学号、班级要与【学生名单】保持一致，否则学情画像无法关联到学生。"),
    ("4", "姓名统一用【虚拟姓名】（如 张同学、李同学），不要填真实姓名。"),
    ("5", "没有数据的行留空即可，不要填 0 或「—」占位。"),
    ("6", "填完后把整个 xlsx 文件发回给我，我会导入云端数据库并改造系统。"),
    ("", ""),
    ("排课规则", "《习近平新时代中国特色社会主义思想概论》每周 2 次课、单班共 12 周；共 4 个班：机制2401、机制2402 班为第 1–12 周；软件2403、软件2404 班为第 5–16 周。教学进度的计划周次请按此填写。"),
    ("", ""),
    ("工作表说明", ""),
    ("学生名单", "每个学生的学号、虚拟姓名、所属班级。考勤与学情以此表学号为准。"),
    ("考勤记录", "每次课的日期、班级、应到/实到人数、缺席学生学号（多个用中文逗号分隔）。"),
    ("教学进度", "各班级各章节的计划课时、已授课时、计划周次、完成状态，用于生成教学日历。"),
    ("题库", "题目与答案；有了题库，AI 才能按章节/难度真实组卷。题型：单选/多选/判断/简答/论述。"),
    ("学情数据", "每个学生的预习、作业、实践、参与、活跃度，用于生成学情画像。活跃度填 1-5 整数。"),
    ("", ""),
    ("隐私与合规", "学生姓名均为虚拟标识，数据仅存储在您本人账号下（云端行级隔离），其他账号不可见。"),
]
r = 3
for k, v in notes:
    ws.cell(row=r, column=1, value=k)
    ws.merge_cells(start_row=r, start_column=2, end_row=r, end_column=6)
    c = ws.cell(row=r, column=2, value=v)
    if k in ("填写规则", "工作表说明"):
        ws.cell(row=r, column=1).font = Font(bold=True, color=XL_RED_DARK, size=11)
        c.font = Font(bold=True, color=XL_RED_DARK, size=11)
    else:
        ws.cell(row=r, column=1).font = Font(bold=True, color=XL_DARK, size=10)
        c.font = Font(size=10, color=XL_DARK)
    c.alignment = Alignment(wrap_text=True, vertical="center")
    ws.row_dimensions[r].height = 30 if len(v) > 45 else 22
    r += 1
ws.column_dimensions["A"].width = 14
for col in "BCDEF":
    ws.column_dimensions[col].width = 18
ws.freeze_panes = "A3"

CLASS_OPTS = ["机制2401班", "机制2402班", "软件2403班", "软件2404班"]
COURSE_OPTS = ["习近平新时代中国特色社会主义思想概论", "形势与政策", "马克思主义基本原理"]


def build_sheet(name, headers, widths, example_rows, data_end, dv_conf, tab=XL_RED):
    ws = wb.create_sheet(name)
    ws.sheet_properties.tabColor = tab
    ncol = len(headers)
    style_header(ws, 1, headers)
    ws.row_dimensions[1].height = 30
    for i, row in enumerate(example_rows, 2):
        for c, v in enumerate(row, 1):
            ws.cell(row=i, column=c, value=v)
    EXAMPLE_END[name] = 1 + len(example_rows)
    style_data_range(ws, 2, 1 + len(example_rows), ncol)
    # 预留空白录入行样式（至 data_end）
    for r in range(EXAMPLE_END[name] + 1, data_end + 1):
        for c in range(1, ncol + 1):
            cell = ws.cell(row=r, column=c)
            cell.border = BORDER
            cell.font = Font(size=10, color=XL_DARK)
            cell.alignment = Alignment(vertical="center", wrap_text=True)
            cell.fill = PatternFill("solid", fgColor=XL_LIGHT if c % 2 else XL_WHITE)
    for idx, w in enumerate(widths, 1):
        ws.column_dimensions[openpyxl.utils.get_column_letter(idx)].width = w
    ws.freeze_panes = "A2"
    ws.auto_filter.ref = f"A1:{openpyxl.utils.get_column_letter(ncol)}{data_end}"
    for col_letter, opts in dv_conf.items():
        add_dv(ws, col_letter, opts, 2, data_end)
    # 表头注释
    for col_letter, txt in dv_conf.get("_comments", {}).items():
        ws[f"{col_letter}1"].comment = Comment(txt, "新思智教")
    return ws

# ---------- 2. 学生名单 ----------
build_sheet(
    "学生名单",
    ["学号", "虚拟姓名", "班级", "备注"],
    [14, 14, 16, 30],
    [
        ["24010101", "张同学", "机制2401班", "示例行，可删除"],
        ["24010102", "李同学", "机制2401班", "示例行，可删除"],
    ],
    60,
    {"C": CLASS_OPTS},
)

# ---------- 3. 考勤记录 ----------
build_sheet(
    "考勤记录",
    ["日期", "班级", "课程", "应到人数", "实到人数", "缺席学号", "备注"],
    [14, 16, 30, 12, 12, 26, 26],
    [
        [date(2026, 11, 16), "机制2401班", "习近平新时代中国特色社会主义思想概论", 42, 39, "24010105、24010112、24010128", "示例行，可删除"],
    ],
    60,
    {"B": CLASS_OPTS, "C": COURSE_OPTS},
)
ws = wb["考勤记录"]
for r in range(2, 61):
    ws.cell(row=r, column=1).number_format = "yyyy-mm-dd"

# ---------- 4. 教学进度 ----------
build_sheet(
    "教学进度",
    ["班级", "课程", "章节", "计划课时", "已授课时", "计划周次", "状态", "备注"],
    [16, 30, 22, 12, 12, 12, 14, 24],
    [
        ["机制2401班", "习近平新时代中国特色社会主义思想概论", "第5章 中国式现代化", 4, 4, "第11-12周", "已完成", "第1-12周班级；每周2次；示例行可删除"],
        ["软件2403班", "习近平新时代中国特色社会主义思想概论", "第6章 本质要求", 4, 2, "第13-14周", "进行中", "第5-16周班级；每周2次；示例行可删除"],
    ],
    60,
    {"A": CLASS_OPTS, "B": COURSE_OPTS, "G": ["未开始", "进行中", "已完成"]},
)

# ---------- 5. 题库 ----------
build_sheet(
    "题库",
    ["题号", "课程", "章节", "题型", "题干", "选项A", "选项B", "选项C", "选项D", "答案", "解析", "难度", "知识点"],
    [8, 26, 20, 12, 40, 18, 18, 18, 18, 10, 34, 10, 18],
    [
        [1, "习近平新时代中国特色社会主义思想概论", "第5章", "单选", "中国式现代化的本质要求共有几方面？", "四方面", "五方面", "六方面", "七方面", "B", "中国式现代化本质要求为五方面。", "中", "本质要求"],
        [2, "习近平新时代中国特色社会主义思想概论", "第5章", "简答", "简述中国式现代化的五个特征。", "", "", "", "", "人口规模巨大、全体人民共同富裕、物质文明和精神文明相协调、人与自然和谐共生、走和平发展道路。", "五个特征为标准表述。", "难", "中国式现代化特征"],
    ],
    80,
    {"B": COURSE_OPTS, "D": ["单选", "多选", "判断", "简答", "论述"], "L": ["易", "中", "难"]},
)

# ---------- 6. 学情数据 ----------
build_sheet(
    "学情数据",
    ["学号", "班级", "课程", "预习完成", "作业成绩", "实践成绩", "课堂参与", "活跃度(1-5)", "备注"],
    [14, 16, 26, 12, 12, 12, 12, 14, 24],
    [
        ["24010101", "机制2401班", "习近平新时代中国特色社会主义思想概论", "是", 88, 92, "积极", 5, "示例行，可删除"],
        ["24010102", "机制2401班", "习近平新时代中国特色社会主义思想概论", "否", 72, 80, "一般", 3, "示例行，可删除"],
    ],
    60,
    {"B": CLASS_OPTS, "C": COURSE_OPTS, "D": ["是", "否"], "G": ["积极", "一般", "较少"], "H": ["1", "2", "3", "4", "5"]},
)

ROOT = Path(__file__).resolve().parents[2]
out = ROOT / 'data' / 'templates' / '新思智教-教学数据收集模板.xlsx'
out.parent.mkdir(parents=True, exist_ok=True)
wb.save(out)
print("OK ->", out)
print("sheets:", wb.sheetnames)
