import {
  defaultLayout,
  documentFormatSchema,
  formatMatchesBody,
  readOfficeBlock,
  sameDocumentFormat,
  type DocumentFormat,
  type ParagraphFormat,
  type TextStyle,
} from '@ai-xiutu/contracts';
import { blockStyleOf } from './rich-commands';

export type Sample = {
  block: Partial<Pick<ParagraphFormat, 'align' | 'spacing' | 'after' | 'firstLine' | 'indent'>>;
  inline: Partial<Pick<TextStyle, 'font' | 'size' | 'color'>>;
};
const classify = (text: string) => /^(#{1,6}) /.exec(text)?.[1] ?? blockStyleOf(text).style;
const blockFields = ['align', 'spacing', 'after', 'firstLine', 'indent'] as const;
const runFields = ['font', 'size', 'color'] as const;

/** Apply formatting by paragraph role. Links, revision references and text always belong to the destination. */
export function matchSampleFormat(
  body: string,
  current: DocumentFormat | null | undefined,
  sourceBody: string,
  source: DocumentFormat,
  groups = { paragraph: true, text: true },
) {
  const refs = new Map(source.paragraphs.map((p) => [p.line, p])),
    samples = new Map<string, Sample>();
  let sourceFence = '';
  sourceBody.split(/\r\n?|\n/).forEach((text, line) => {
    const marker = /^\s*(\x60{3,}|~{3,})/.exec(text)?.[1];
    if (marker && !sourceFence) {
      sourceFence = marker;
      return;
    }
    if (sourceFence) {
      if (
        marker &&
        marker[0] === sourceFence[0] &&
        marker.length >= sourceFence.length &&
        text.trim() === marker
      )
        sourceFence = '';
      return;
    }
    const p = refs.get(line);
    if (!p || !text.trim() || readOfficeBlock(text)) return;
    const role = classify(text);
    if (samples.has(role)) return;
    const block = Object.fromEntries(
      blockFields.filter((k) => groups.paragraph && p[k] !== undefined).map((k) => [k, p[k]]),
    );
    const start = blockStyleOf(text).prefix.length;
    const cover = p.runs.filter((r) => r.to > start);
    const inline = Object.fromEntries(
      runFields
        .filter((k) => {
          if (!groups.text || !cover.length || cover[0]![k] === undefined) return false;
          let at = start;
          for (const r of cover) {
            if (r.from > at || r[k] !== cover[0]![k]) return false;
            at = r.to;
          }
          return at === text.length;
        })
        .map((k) => [k, cover[0]![k]]),
    );
    if (Object.keys(block).length || Object.keys(inline).length)
      samples.set(role, { block, inline });
  });
  const existing = new Map(current?.paragraphs.map((p) => [p.line, p]));
  const out: ParagraphFormat[] = [],
    touched: string[] = [];
  const changes: { line: number; text: string; before: ParagraphFormat; after: ParagraphFormat; sample:Sample }[] =
    [];
  const lines = body.split(/\r\n?|\n/);
  let fenced = false;
  for (const [line, text] of lines.entries()) {
    const p = existing.get(line),
      fence = /^\s*(?:\x60{3,}|~{3,})/.test(text);
    const sample =
      !fenced && !fence && text.trim() && !readOfficeBlock(text)
        ? samples.get(classify(text))
        : undefined;
    if (fence) fenced = !fenced;
    if (!sample) {
      if (p) out.push(p);
      continue;
    }
    const start = blockStyleOf(text).prefix.length,
      edges = new Set([0, start, text.length]),
      prior = p?.runs ?? [];
    for (const r of prior) {
      edges.add(r.from);
      edges.add(r.to);
    }
    const borders = [...edges].sort((a, b) => a - b),
      runs: ParagraphFormat['runs'] = [];
    let i = 0;
    for (let j = 0; j + 1 < borders.length; j++) {
      const from = borders[j]!,
        to = borders[j + 1]!;
      while (i < prior.length && prior[i]!.to <= from) i++;
      const r = prior[i],
        own = r && r.from <= from && r.to >= to ? r : undefined;
      const merged = { ...own, ...(from >= start ? sample.inline : {}), from, to };
      if (Object.keys(merged).length > 2) runs.push(merged);
    }
    const next = { ...p, line, ...sample.block, runs };
    out.push(next);
    const before = p ?? { line, runs: [] };
    if (
      !sameDocumentFormat({ version: 1, paragraphs: [before] }, { version: 1, paragraphs: [next] })
    ) {
      touched.push(text.slice(0, 70));
      changes.push({ line, text, before, after: next,sample });
    }
  }
  const layout = source.layout
    ? {
        ...(current?.layout ?? defaultLayout),
        ...(groups.text ? { font: source.layout.font, size: source.layout.size } : {}),
        ...(groups.paragraph ? { line: source.layout.line, align: source.layout.align } : {}),
      }
    : current?.layout;
  const format: DocumentFormat = { version: 1, paragraphs: out, ...(layout ? { layout } : {}) };
  if (!documentFormatSchema.safeParse(format).success || !formatMatchesBody(body, format))
    return null;
  const layoutChanged =
    !!source.layout &&
    !sameDocumentFormat(
      { version: 1, paragraphs: [], layout: current?.layout },
      { version: 1, paragraphs: [], layout },
    );
  return {
    format,
    changes,
    lines: touched.length,
    examples: touched.slice(0, 4),
    layout: layoutChanged,
  };
}

export function selectedSampleFormat(
  current: DocumentFormat | null | undefined,
  proposal: NonNullable<ReturnType<typeof matchSampleFormat>>,
  excluded: ReadonlySet<number>,
  useLayout: boolean,
): DocumentFormat {
  const paragraphs = new Map(current?.paragraphs.map((p) => [p.line, p]));
  for (const change of proposal.changes)
    if (!excluded.has(change.line)) paragraphs.set(change.line, change.after);
  const layout = useLayout ? proposal.format.layout : current?.layout;
  return {
    version: 1,
    paragraphs: [...paragraphs.values()].sort((a, b) => a.line - b.line),
    ...(layout ? { layout } : {}),
  };
}
