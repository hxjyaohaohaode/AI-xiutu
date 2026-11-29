import {
  defaultLayout,
  readOfficeBlock,
  writePresentation,
  type OfficeBlock,
  type PresentationDoc,
  type PresentationSlide,
  type SlideElement,
} from '@ai-xiutu/contracts';
import {
  calculatedTable,
  contentBlocks,
  createChartSnapshot,
  readProjectSheet,
} from '@ai-xiutu/contracts/office-data';
import type { ProjectDocument } from '../lib/types';
import { t } from '../i18n';
import { secureUuid } from '../lib/uuid';
import { officeLayout } from './office-layout';

type Visual = Extract<OfficeBlock, { kind: 'chart' | 'image' }>;
type Section = { title: string; paragraphs: string[]; visuals: Visual[] };
type Source = Pick<ProjectDocument, 'id' | 'version' | 'title' | 'body' | 'formatting'>;

function sectionsOf(source: Source): Section[] {
  const sheet = readProjectSheet(source.body);
  if (sheet) {
    const chart = createChartSnapshot(
      calculatedTable(sheet.table),
      source.title,
      source.formatting?.layout?.chart ?? defaultLayout.chart,
      { documentId: source.id, version: source.version },
    );
    return [{ title: source.title, paragraphs: [], visuals: [{ kind: 'chart', chart }] }];
  }
  const layout = officeLayout(source.body, source.formatting ?? { version: 1, paragraphs: [] });
  const plain = (line: number, text: string) =>
    layout
      .paragraph(line, text)
      .runs.map((run) => run.text)
      .join('');
  const sections: Section[] = [];
  let section: Section = { title: source.title, paragraphs: [], visuals: [] };
  let hasHeading = false;
  for (const block of contentBlocks(source.body, true)) {
    if (block.kind === 'heading') {
      if (hasHeading || section.paragraphs.length || section.visuals.length) sections.push(section);
      section = { title: plain(block.line, block.text), paragraphs: [], visuals: [] };
      hasHeading = true;
    } else if (block.kind === 'table') {
      section.paragraphs.push(
        block.headers.join('  ·  '),
        ...block.rows.map((row) => row.join('  ·  ')),
      );
    } else if (block.kind === 'list') {
      section.paragraphs.push(
        ...block.items.map(
          (item, i) =>
            (block.ordered ? String(item.number ?? i + 1) + '. ' : '• ') +
            plain(block.line + i, item.text),
        ),
      );
    } else if (block.kind === 'paragraph') {
      for (const [index, line] of block.text.split('\n').entries()) {
        const embed = readOfficeBlock(line);
        if (embed?.kind === 'chart' || embed?.kind === 'image') section.visuals.push(embed);
        else if (embed?.kind === 'note') section.paragraphs.push(embed.text);
        else if (embed?.kind === 'reference')
          section.paragraphs.push(embed.title + ' · V' + embed.version);
        else if (embed?.kind === 'audio') section.paragraphs.push(t('音频') + ' · ' + embed.title);
        else section.paragraphs.push(plain(block.line + index, line));
      }
    } else section.paragraphs.push(block.text);
  }
  sections.push(section);
  return sections;
}

// Use conservative full-width glyph equivalents so CJK, Latin and mixed text paginate
// before the slide frame fills up. Keep the actual text intact in each editable box.
function textPages(text: string, columns: number, maxLines: number): string[] {
  const pages: string[] = [];
  let chars: string[] = [],
    width = 0,
    lines = 1;
  for (const char of text) {
    const size = char.codePointAt(0)! > 255 ? 1 : char === '\t' ? 2 : 0.58;
    if (char === '\n' || width + size > columns) {
      lines++;
      width = 0;
    }
    if (lines > maxLines) {
      pages.push(chars.join(''));
      chars = [];
      lines = 1;
      if (char === '\n') continue;
    }
    chars.push(char);
    if (char !== '\n') width += size;
  }
  if (chars.length) pages.push(chars.join(''));
  return pages;
}

function textBox(
  text: string,
  x: number,
  y: number,
  width: number,
  height: number,
  size: number,
  bold = false,
): SlideElement {
  return {
    id: secureUuid(),
    kind: 'text',
    x,
    y,
    width,
    height,
    rotation: 0,
    text,
    size,
    font: 'Arial',
    color: bold ? '#152F31' : '#263C40',
    align: 'left',
    bold,
  };
}

// Reports already contain a chart and its source table. Keep the summary uncluttered
// and paginate the exact table across editable columns. Preserve original values in notes.
export function reportSlides(source: Source, includeAppendix = true): PresentationSlide[] | null {
  const [summaryLine, provenance, data, graphic, ...appendix] = source.body.split(/\r?\n\s*\r?\n/);
  if (
    !summaryLine ||
    !provenance ||
    !data ||
    !graphic ||
    !/^源表版本 V\d+ · \d{4}-\d{2}-\d{2}T/.test(provenance)
  )
    return null;
  const summary = readOfficeBlock(summaryLine),
    visual = readOfficeBlock(graphic);
  if (
    summary?.kind !== 'note' ||
    !/^参与记录 \d+ \/ \d+/.test(summary.text) ||
    visual?.kind !== 'chart'
  )
    return null;
  const blocks = contentBlocks(data, true);
  const table = blocks[0];
  if (
    blocks.length !== 1 ||
    table?.kind !== 'table' ||
    table.rows.at(-1)?.[0] !== '合计' ||
    table.headers.length < 2
  )
    return null;
  // Long narrative entries use the standard text-pagination path.
  if (
    source.title.length > 70 ||
    [table.headers, ...table.rows].some((row) => row.some((value) => value.length > 32))
  )
    return null;
  const valueText = (s: string) =>
    /^-?\d+(?:\.\d+)?%?$/.test(s) && Number.isFinite(Number(s.replace('%', '')))
      ? Intl.NumberFormat('zh-CN', { maximumFractionDigits: 2 }).format(
          Number(s.replace('%', '')),
        ) + (s.endsWith('%') ? '%' : '')
      : s;
  const base = (title: string): PresentationSlide => ({
    id: secureUuid(),
    name: title.slice(0, 120),
    background: '#FAFBF7',
    elements: [textBox(title, 84, 73, 1432, 145, 44, true)],
  });
  const first = base(source.title);
  const grand = table.rows.at(-1)!.at(-1)!,
    parts = summary.text.split(' · ');
  first.elements.push(
    textBox(visual.chart.title, 86, 292, 545, 85, 28),
    textBox(valueText(grand) || '—', 84, 390, 530, 135, 72, true),
    textBox(
      parts.slice(0, parts[1]?.startsWith('有效数值 ') ? 2 : 1).join('\n'),
      86,
      586,
      515,
      155,
      25,
    ),
    {
      id: secureUuid(),
      kind: 'chart',
      chart: visual.chart,
      x: 657,
      y: 245,
      width: 859,
      height: 528,
      rotation: 0,
    },
  );
  first.notes = summary.text + '\n' + provenance;
  const pages = [first];
  const rowCount = 7,
    columnCount = 3;
  for (let r = 0; r < table.rows.length; r += rowCount)
    for (let col = 1; col < table.headers.length; col += columnCount) {
      if (pages.length >= 50) throw Error(t('这份内容超过 50 页，请按章节拆分后制作演示。'));
      const columns = [0, ...table.headers.slice(col, col + columnCount).map((_, i) => i + col)];
      const records = table.rows.slice(r, r + rowCount),
        page = base(t('分组明细'));
      const colWidth = 1432 / columns.length;
      columns.forEach((column, i) => {
        const x = 84 + Math.round(i * colWidth);
        const box = (s: string, y: number, bold = false) => ({
          ...textBox(s, x, y, Math.floor(colWidth) - 26, 69, s.length > 16 ? 18 : 26, bold),
          align: column ? ('right' as const) : ('left' as const),
        });
        page.elements.push(box(table.headers[column]!, 235, true));
        records.forEach((row, j) =>
          page.elements.push(
            box(column ? valueText(row[column]!) : row[column]!, 318 + j * 69, row[0] === '合计'),
          ),
        );
      });
      page.notes = [
        provenance,
        columns.map((c) => table.headers[c]).join(' · '),
        ...records.map((row) => columns.map((c) => row[c]).join(' · ')),
      ].join('\n');
      pages.push(page);
    }
  if (includeAppendix && appendix.some((p) => p.trim())) {
    const extra = editableBriefDeck({ ...source, body: appendix.join('\n\n') }).slides;
    if (pages.length + extra.length > 50)
      throw Error(t('这份内容超过 50 页，请按章节拆分后制作演示。'));
    pages.push(...extra);
  }
  return pages;
}

export function editableBriefDeck(source: Source): PresentationDoc {
  const reports = reportSlides(source);
  if (reports)
    return {
      version: 1,
      source: { documentId: source.id, version: source.version },
      slides: reports,
    };
  const slides: PresentationSlide[] = [];
  for (const section of sectionsOf(source)) {
    // Long headings keep their full wording in the body. Only slide navigation names are shortened.
    const titleParts = textPages(section.title, 19, 2);
    const heading = titleParts[0] ?? source.title;
    const bodyText = [...titleParts.slice(1), ...section.paragraphs].join('\n');
    const pages = textPages(bodyText, section.visuals.length ? 15 : 35, 11);
    const count = Math.max(1, pages.length, section.visuals.length);
    for (let i = 0; i < count; i++) {
      if (slides.length >= 50) throw new Error(t('这份内容超过 50 页，请按章节拆分后制作演示。'));
      const text = pages[i],
        visual = section.visuals[i];
      const elements: SlideElement[] = [
        {
          id: secureUuid(),
          kind: 'shape',
          shape: 'rectangle',
          color: '#247C70',
          x: 84,
          y: 62,
          width: 74,
          height: 30,
          rotation: 0,
        },
        textBox(heading, 84, 116, 1432, 170, 43, true),
      ];
      if (text) elements.push(textBox(text, 84, 296, visual ? 606 : 1432, 526, 22));
      if (visual) {
        const box = {
          id: secureUuid(),
          x: text ? 734 : 84,
          y: 282,
          width: text ? 782 : 1432,
          height: 552,
          rotation: 0,
        };
        elements.push(
          visual.kind === 'chart'
            ? { ...box, kind: 'chart', chart: visual.chart }
            : { ...box, kind: 'image', assetId: visual.assetId, alt: visual.title },
        );
      }
      slides.push({
        id: secureUuid(),
        name: heading.slice(0, 120),
        background: '#FAFBF7',
        elements,
      });
    }
  }
  return { version: 1, source: { documentId: source.id, version: source.version }, slides };
}

export function presentationFromBrief(source: Source): string {
  const body = writePresentation(editableBriefDeck(source));
  if (!body) throw new Error(t('演示内容超过保存范围。'));
  return body;
}
