import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { AlignmentType, Document, ImageRun, Packer, Paragraph, Table, TableCell, TableRow } from 'docx';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import PptxGenJS from 'pptxgenjs';
import sharp from 'sharp';

export async function writeImmersiveOfficeFixtures(directory) {
  await mkdir(directory, { recursive: true });
  const img = await sharp({
    create: { width: 192, height: 128, channels: 3, background: '#b27345' },
  }).png().toBuffer();
  const table = new Table({
    rows: [['工序', '观察结果'], ['上釉', '半透明']].map((cells) =>
      new TableRow({ children: cells.map((text) => new TableCell({ children: [new Paragraph(text)] })) }),
    ),
  });
  const document = new Document({
    sections: [{
      children: [
        new Paragraph('沿器口描出曲线。'),
        new Paragraph({
          alignment: AlignmentType.CENTER,
          children: [new ImageRun({ type: 'png', data: img, transformation: { width: 192, height: 128 } })],
        }),
        table,
        new Paragraph('检查器物编号。'),
      ],
    }],
  });
  await writeFile(resolve(directory, '陶艺记录原稿.docx'), await Packer.toBuffer(document));

  const deck = new PptxGenJS();
  deck.layout = 'LAYOUT_WIDE';
  for (const [title, number] of [['开放日参与周报', '32'], ['分组明细', '5']]) {
    const slide = deck.addSlide();
    slide.addText(title, { x: 0.6, y: 0.6, w: 11, h: 0.8, fontSize: 29, bold: true });
    slide.addText(number, { x: 0.6, y: 1.75, w: 5, h: 1, fontSize: 44 });
  }
  await deck.writeFile({ fileName: resolve(directory, '开放日参与汇报.pptx') });

  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  for (const title of ['Review notes', 'Attendance records', 'Project handoff']) {
    const page = pdf.addPage([595, 842]);
    page.drawText(title, { x: 66, y: 744, size: 22, font });
    page.drawText('Ceramics workshop and open day', { x: 66, y: 704, size: 12, font });
  }
  await writeFile(resolve(directory, '三节原件选段核对.pdf'), await pdf.save());
}
