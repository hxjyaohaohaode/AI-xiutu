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

export function editableBriefDeck(source: Source): PresentationDoc {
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
