"""Write the illustrated, two-section Word input using the supplied house template."""
import argparse
import sys
from pathlib import Path
from docx.shared import Inches

parser = argparse.ArgumentParser()
parser.add_argument("--template-directory", type=Path, required=True)
parser.add_argument("--photo", type=Path, required=True)
parser.add_argument("--output", type=Path, required=True)
args = parser.parse_args()
sys.path.insert(0, str(args.template_directory.resolve()))
import document_style

doc = document_style.new_document()
document_style.add_paragraph(doc, "观察器形", "heading1")
document_style.add_paragraph(doc, "沿器口比较曲线，画下所见轮廓。")
picture = doc.add_paragraph()
document_style.format_paragraph(picture, "caption")
picture.add_run().add_picture(str(args.photo), width=Inches(2.1))
document_style.add_paragraph(doc, "说明釉色", "heading1")
document_style.add_paragraph(doc, "在相同光线下记录釉色变化。")
doc.save(str(args.output))
