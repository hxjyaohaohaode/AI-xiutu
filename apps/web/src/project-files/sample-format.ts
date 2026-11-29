import {
  defaultLayout,
  documentFormatSchema,
  formatMatchesBody,
  readOfficeBlock,
  type DocumentFormat,
  type ParagraphFormat,
  type TextStyle,
} from '@ai-xiutu/contracts';
import { blockStyleOf } from './rich-commands';

type Sample = {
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
) {
  const refs = new Map(source.paragraphs.map((p) => [p.line, p])),
    samples = new Map<string, Sample>();
  sourceBody.split(/\r\n?|\n/).forEach((text, line) => {
    const p = refs.get(line);
    if (!p || !text.trim() || readOfficeBlock(text)) return;
    const role = classify(text);
    if (samples.has(role)) return;
    const block = Object.fromEntries(
      blockFields.filter((k) => p[k] !== undefined).map((k) => [k, p[k]]),
    );
    const start = blockStyleOf(text).prefix.length;
    const cover = p.runs.filter((r) => r.to > start);
    const inline = Object.fromEntries(
      runFields
        .filter((k) => {
          if (!cover.length || cover[0]![k] === undefined) return false;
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
    touched.push(text.slice(0, 70));
  }
  const layout = source.layout
    ? {
        ...(current?.layout ?? defaultLayout),
        font: source.layout.font,
        size: source.layout.size,
        line: source.layout.line,
        align: source.layout.align,
      }
    : current?.layout;
  const format: DocumentFormat = { version: 1, paragraphs: out, ...(layout ? { layout } : {}) };
  if (!documentFormatSchema.safeParse(format).success || !formatMatchesBody(body, format))
    return null;
  return { format, lines: touched.length, examples: touched.slice(0, 4), layout: !!source.layout };
}
