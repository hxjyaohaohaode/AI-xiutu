"""Two Word inputs with different formatting, a real external hyperlink, and a private embedded photograph."""
import argparse
from pathlib import Path
import sys
from docx.enum.section import WD_SECTION_START
from docx.enum.style import WD_STYLE_TYPE
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.opc.constants import RELATIONSHIP_TYPE as RT
from docx.shared import Inches, Pt

parser = argparse.ArgumentParser()
parser.add_argument('--template-directory', required=True, type=Path)
parser.add_argument('--photo', required=True, type=Path)
parser.add_argument('--out', required=True, type=Path)
args = parser.parse_args()
sys.path.insert(0, str(args.template_directory.resolve()))
import document_style
args.out.mkdir(parents=True, exist_ok=True)
original = document_style.new_document()
p = document_style.add_paragraph(original, '沿器口描出曲线，参阅')
p.paragraph_format.first_line_indent = Pt(9)
link = OxmlElement('w:hyperlink')
link.set(qn('r:id'), p.part.relate_to('https://example.org/pottery', RT.HYPERLINK, is_external=True))
r = OxmlElement('w:r')
txt = OxmlElement('w:t')
txt.text = '观察指引'
r.append(txt)
link.append(r)
p._p.append(link)
document_style.add_paragraph(original, '保留釉色记录的原有排版。')
picture = original.add_paragraph()
document_style.format_paragraph(picture,'caption')
picture.add_run().add_picture(str(args.photo),width=Inches(2))
# Retain actual section boundaries, numbering, table structure and footer field instructions.
original.add_section(WD_SECTION_START.NEW_PAGE)
p = document_style.add_paragraph(original, '核对编号和釉色。')
numbering = p._p.get_or_add_pPr().get_or_add_numPr()
numbering.get_or_add_ilvl().val = 0
numbering.get_or_add_numId().val = 5
document_style.add_table(original, ['工序', '观察结果'], [['上釉', '半透明']])
document_style.add_paragraph(original, '表 1  工序观察记录。', 'caption')
equation = OxmlElement('m:oMath')
math_run = OxmlElement('m:r')
math_text = OxmlElement('m:t')
math_text.text = 'x + 12 = 20'
math_run.append(math_text)
equation.append(math_run)
original.add_paragraph()._p.append(equation)
section = original.add_section(WD_SECTION_START.NEW_PAGE)
section.footer.is_linked_to_previous = False
footer = section.footer.paragraphs[0]
footer.alignment = WD_ALIGN_PARAGRAPH.CENTER
field = OxmlElement('w:fldSimple')
field.set(qn('w:instr'), ' PAGE ')
footer._p.append(field)
document_style.add_paragraph(original, '第三节的原始存档。')
original.save(args.out / '陶艺记录原稿.docx')

sample = document_style.new_document()
parent = sample.styles.add_style('StudioReferenceBase',WD_STYLE_TYPE.PARAGRAPH)
parent.base_style=sample.styles['Normal']
parent.font.name='FZKai-Z03S'
parent.font.size=Pt(16)
parent.element.get_or_add_rPr().rFonts.set(qn('w:eastAsia'),'FZKai-Z03S')
parent.paragraph_format.first_line_indent=Pt(18)
parent.paragraph_format.space_after=Pt(12)
child=sample.styles.add_style('StudioReferenceChild',WD_STYLE_TYPE.PARAGRAPH)
child.base_style=parent
child.paragraph_format.alignment=WD_ALIGN_PARAGRAPH.RIGHT
sample.add_paragraph('这段样稿内容不能写入目标文档。',style=child)
sample.save(args.out / '继承样式样稿.docx')
parent.paragraph_format.first_line_indent = Pt(36)
sample.save(args.out / '36磅首行样稿.docx')
