import {
  documentColors,
  documentFonts,
  documentGaps,
  documentHighlights,
  documentLineSpacing,
  documentSizes,
  type ParagraphFormat,
  type TextStyle,
} from '@ai-xiutu/contracts';

type Paragraph = Partial<Omit<ParagraphFormat, 'line' | 'runs'>>;
type Style = { run: TextStyle; paragraph: Paragraph; level?: number };
const empty: Style = { run: {}, paragraph: {} };
const inner = (xml: string, tag: string) =>
  new RegExp('<w:' + tag + '(?:\\s[^>]*)?>([\\s\\S]*?)</w:' + tag + '>').exec(xml)?.[1] ?? '';
const tag = (xml: string, key: string) =>
  new RegExp('<w:' + key + '\\b[^>]*>').exec(xml)?.[0] ?? '';
const attr = (xml: string, key: string) => new RegExp('\\bw:' + key + '="([^"]*)"').exec(xml)?.[1];
const val = (xml: string, key: string) => attr(tag(xml, key), 'val');
const off = (v: string | undefined) => v === '0' || v === 'false' || v === 'off' || v === 'none';

export function runProperties(xml: string, base: TextStyle = {}, styleLayer = false): TextStyle {
  const out = { ...base };
  for (const [name, key] of [
    ['b', 'bold'],
    ['i', 'italic'],
    ['strike', 'strike'],
    ['u', 'underline'],
  ] as const) {
    const node = tag(xml, name);
    if (!node) continue;
    if (styleLayer && name !== 'u') {
      if (!off(attr(node, 'val'))) {
        if (out[key]) delete out[key];
        else out[key] = true;
      }
    } else if (off(attr(node, 'val'))) delete out[key];
    else out[key] = true;
  }
  const fonts = tag(xml, 'rFonts');
  if (fonts) {
    const face = [attr(fonts, 'eastAsia'), attr(fonts, 'ascii'), attr(fonts, 'hAnsi')]
      .map((n) => documentFonts.find((f) => f === n))
      .find(Boolean);
    if (face) out.font = face;
  }
  const size = documentSizes.find((n) => n === Number(val(xml, 'sz')) / 2);
  if (size) out.size = size;
  const color = val(xml, 'color');
  if (color) {
    const found = documentColors.find((c) => c === '#' + color.toUpperCase());
    if (found) out.color = found;
    else delete out.color;
  }
  const mark = val(xml, 'highlight');
  if (mark) {
    const found = documentHighlights.find((c) => c === mark);
    if (found) out.highlight = found;
    else delete out.highlight;
  }
  const align = val(xml, 'vertAlign');
  if (align) {
    if (align === 'superscript') out.script = 'super';
    else if (align === 'subscript') out.script = 'sub';
    else delete out.script;
  }
  return out;
}
function paraProperties(xml: string, base: Paragraph): Paragraph {
  const out = { ...base },
    ind = tag(xml, 'ind'),
    gap = tag(xml, 'spacing');
  const hanging = attr(ind, 'hanging'),
    first = attr(ind, 'firstLine');
  if (hanging !== undefined || first !== undefined) {
    const pt = (hanging !== undefined ? -Number(hanging) : Number(first)) / 20;
    if (Number.isFinite(pt) && Math.abs(pt) <= 144) out.firstLine = pt;
  }
  const left = attr(ind, 'left') ?? attr(ind, 'start');
  if (left !== undefined) {
    const n = Number(left) / 720;
    if (n === 0) delete out.indent;
    else if (n === 1 || n === 2 || n === 3 || n === 4) out.indent = n;
  }
  const after = documentGaps.find((n) => n === Number(attr(gap, 'after')) / 20);
  if (after !== undefined) out.after = after;
  if (attr(gap, 'line') !== undefined) {
    const spacing = documentLineSpacing.find((n) => n === Number(attr(gap, 'line')) / 240);
    if (spacing && !['exact', 'atLeast'].includes(attr(gap, 'lineRule') ?? ''))
      out.spacing = spacing;
    else delete out.spacing;
  }
  const align = val(xml, 'jc');
  if (align === 'both') out.align = 'justify';
  else if (align === 'left' || align === 'center' || align === 'right') out.align = align;
  return out;
}

/** Resolve package-local Word defaults and basedOn chains. A malformed cycle or excessively deep
 * style tree cannot loop. Direct paragraph/run properties are applied after inherited styles. */
export function wordStyles(xml: string) {
  type Entry = {
    id: string;
    parent?: string;
    kind: string;
    run: string;
    paragraph: string;
    level?: number;
  };
  const styles = new Map<string, Entry>(),
    cache = new Map<string, Style>();
  const defaults = inner(xml, 'docDefaults');
  const base: Style = {
    run: runProperties(inner(defaults, 'rPr')),
    paragraph: paraProperties(inner(defaults, 'pPr'), {}),
  };
  let defaultId = '';
  for (const m of xml.matchAll(/<w:style\b([^>]*)>([\s\S]*?)<\/w:style>/g)) {
    const id = attr(m[1]!, 'styleId'),
      kind = attr(m[1]!, 'type') ?? '';
    if (!id || (kind !== 'paragraph' && kind !== 'character')) continue;
    const text = m[2]!,
      p = inner(text, 'pPr'),
      outline = val(p, 'outlineLvl'),
      name = val(text, 'name') ?? id;
    const heading = /^(?:heading|标题)\s*([1-6])$/i.exec(name);
    const level =
      outline !== undefined && /^[0-5]$/.test(outline)
        ? Number(outline) + 1
        : heading
          ? Number(heading[1])
          : undefined;
    styles.set(id, {
      id,
      kind,
      parent: val(text, 'basedOn'),
      paragraph: p,
      run: inner(text, 'rPr'),
      level,
    });
    if (kind === 'paragraph' && attr(m[1]!, 'default') === '1') defaultId = id;
  }
  function resolve(id: string, stack: Set<string>): Style {
    const entry = styles.get(id);
    if (!entry || stack.has(id) || stack.size >= 64) return base;
    const saved = cache.get(id);
    if (saved) return saved;
    const parent =
      entry.parent && styles.get(entry.parent)?.kind === entry.kind
        ? resolve(entry.parent, new Set([...stack, id]))
        : base;
    const value = {
      paragraph: paraProperties(entry.paragraph, parent.paragraph),
      run: runProperties(entry.run, parent.run, true),
      level: entry.level ?? parent.level,
    };
    cache.set(id, value);
    return value;
  }
  function character(id: string | undefined, parent: TextStyle) {
    if (!id) return parent;
    const chain: Entry[] = [],
      seen = new Set<string>();
    let item = styles.get(id);
    while (item?.kind === 'character' && !seen.has(item.id) && chain.length < 64) {
      seen.add(item.id);
      chain.push(item);
      item = item.parent ? styles.get(item.parent) : undefined;
    }
    return chain.reverse().reduce((format, s) => runProperties(s.run, format, true), parent);
  }
  return {
    paragraph(text: string): Style {
      const p = inner(text, 'pPr'),
        id = val(p, 'pStyle') ?? defaultId;
      const parent = id ? resolve(id, new Set()) : base;
      const explicit = val(p, 'outlineLvl');
      const level =
        explicit !== undefined
          ? /^[0-5]$/.test(explicit)
            ? Number(explicit) + 1
            : undefined
          : (parent.level ??
            Number(/^(?:Heading|标题)\s*([1-6])$/i.exec(id)?.[1] ?? (/^Title$/i.test(id) ? 1 : 0)));
      return { ...empty, run: parent.run, paragraph: paraProperties(p, parent.paragraph), level };
    },
    run(xml: string, parent: TextStyle) {
      const direct = inner(xml, 'rPr');
      return runProperties(direct, character(val(direct, 'rStyle'), parent));
    },
  };
}
