import { zip, strFromU8, strToU8 } from 'fflate';
import { readOfficeBlock } from '@ai-xiutu/contracts';
import { docxFromBlob, type NativeParagraphSpan } from '../file-center/convert';
import { readZip } from '../file-center/archives';
import type { Sample } from './sample-format';

const word = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const pOrder =
  'pStyle keepNext keepLines pageBreakBefore framePr widowControl numPr suppressLineNumbers pBdr shd tabs suppressAutoHyphens kinsoku wordWrap overflowPunct topLinePunct autoSpaceDE autoSpaceDN bidi adjustRightInd snapToGrid spacing ind contextualSpacing mirrorIndents suppressOverlap jc textDirection textAlignment textboxTightWrap outlineLvl divId cnfStyle rPr sectPr pPrChange'.split(
    ' ',
  );
const rOrder =
  'rStyle rFonts b bCs i iCs caps smallCaps strike dstrike outline shadow emboss imprint noProof snapToGrid vanish webHidden color spacing w kern position sz szCs highlight u effect bdr shd fitText vertAlign rtl cs em lang eastAsianLayout specVanish oMath rPrChange'.split(
    ' ',
  );
function child(parent: Element, tag: string, order?: string[]) {
  const present = Array.from(parent.children).find(
    (el) => el.localName === tag && el.namespaceURI === word,
  );
  if (present) return present;
  const el = parent.ownerDocument.createElementNS(word, 'w:' + tag);
  const later = order
    ? Array.from(parent.children).find((n) => order.indexOf(n.localName) > order.indexOf(tag))
    : parent.firstChild;
  parent.insertBefore(el, later ?? null);
  return el;
}
const set = (node: Element, key: string, value: string | number) =>
  node.setAttributeNS(word, 'w:' + key, String(value));
function formatNativeParagraph(xml: string, rootTag: string, style: Sample) {
  const doc = new DOMParser().parseFromString(rootTag + xml + '</w:document>', 'application/xml');
  const p = doc.documentElement.firstElementChild;
  if (
    !p ||
    p.localName !== 'p' ||
    p.namespaceURI !== word ||
    doc.getElementsByTagName('parsererror').length
  )
    throw Error('原稿包含无法定位的段落。');
  const { block, inline } = style;
  if (Object.keys(block).length) {
    const props = child(p, 'pPr');
    if (block.align)
      set(child(props, 'jc', pOrder), 'val', block.align === 'justify' ? 'both' : block.align);
    if (block.firstLine !== undefined || block.indent !== undefined) {
      const ind = child(props, 'ind', pOrder);
      if (block.firstLine !== undefined) {
        for (const a of ['firstLine', 'hanging', 'firstLineChars', 'hangingChars'])
          ind.removeAttributeNS(word, a);
        set(
          ind,
          block.firstLine < 0 ? 'hanging' : 'firstLine',
          Math.round(Math.abs(block.firstLine) * 20),
        );
      }
      if (block.indent !== undefined) {
        for (const a of ['leftChars', 'start', 'startChars']) ind.removeAttributeNS(word, a);
        set(ind, 'left', block.indent * 720);
      }
    }
    if (block.spacing !== undefined || block.after !== undefined) {
      const spacing = child(props, 'spacing', pOrder);
      if (block.spacing !== undefined) {
        set(spacing, 'line', block.spacing * 240);
        set(spacing, 'lineRule', 'auto');
      }
      if (block.after !== undefined) {
        for (const a of ['afterLines', 'afterAutospacing']) spacing.removeAttributeNS(word, a);
        set(spacing, 'after', block.after * 20);
      }
    }
  }
  if (Object.keys(inline).length)
    for (const run of Array.from(p.getElementsByTagNameNS(word, 'r'))) {
      if (run.closest('p') && run.closest('p') !== p) continue;
      if (!Array.from(run.children).some((el) => el.localName === 't' && el.namespaceURI === word))
        continue;
      let ancestor: Element | null = run.parentElement,
        editable = true;
      while (ancestor && ancestor !== p) {
        if (
          ancestor.namespaceURI !== word ||
          ['del', 'p', 'drawing', 'object', 'moveFrom'].includes(ancestor.localName)
        ) {
          editable = false;
          break;
        }
        ancestor = ancestor.parentElement;
      }
      if (!editable) continue;
      const props = child(run, 'rPr');
      if (inline.font) {
        const fonts = child(props, 'rFonts', rOrder);
        for (const attr of ['ascii', 'hAnsi', 'eastAsia', 'cs']) {
          fonts.removeAttributeNS(word, attr === 'cs' ? 'cstheme' : attr + 'Theme');
          set(fonts, attr, inline.font);
        }
      }
      if (inline.size) {
        for (const name of ['sz', 'szCs']) set(child(props, name, rOrder), 'val', inline.size * 2);
      }
      if (inline.color) {
        const color = child(props, 'color', rOrder);
        for (const a of ['themeColor', 'themeTint', 'themeShade']) color.removeAttributeNS(word, a);
        set(color, 'val', inline.color.slice(1));
      }
    }
  return new XMLSerializer().serializeToString(p);
}
/** Repackage the user-selected original. Outside the selected body paragraphs every ZIP
 * part (including section headers, fields, equations and embedded objects) retains its bytes. */
export async function formattedWordOriginal(
  file: File,
  body: string,
  changes: { line: number; sample: Sample }[],
) {
  if (!changes.length) throw Error('请先选中要套版的段落。');
  if (file.size > 48 * 1024 ** 2) throw Error('原稿超过 48 MB。');
  const spans = new Map<number, NativeParagraphSpan>();
  const draft = await docxFromBlob(file.name, file, spans);
  const visible = (text: string) =>
    text
      .split(/\r\n?|\n/)
      .map((value, i) => ({ value, i }))
      .filter((x) => x.value.trim() && !readOfficeBlock(x.value));
  const from = visible(draft.body),
    to = visible(body);
  if (from.length !== to.length || from.some((v, i) => v.value !== to[i]?.value))
    throw Error('原稿正文与当前文档不一致，请选择对应原件。');
  const positions = new Map(to.map((v, i) => [v.i, spans.get(from[i]!.i)]));
  const replacements = changes
    .map((c) => {
      const span = positions.get(c.line);
      if (!span) throw Error('所选内容包含非正文段落，请取消该项后另存。');
      return { ...span, sample: c.sample };
    })
    .sort((a, b) => b.start - a.start);
  const { items, skipped } = await readZip(file, '');
  const parts: Record<string, Uint8Array> = Object.create(null);
  if (skipped || items.length > 4096 || items.reduce((n, i) => n + i.size, 0) > 128 * 1024 ** 2)
    throw Error('原稿包超出无损处理范围。');
  for (const entry of items) {
    const name = entry.path.replace(/^\//, '');
    if (parts[name] || entry.unavailable || /(^|\/)_xmlsignatures\//i.test(name))
      throw Error('此原稿的签名或打包方式不支持局部套版。');
    parts[name] = new Uint8Array(await (await entry.blob()).arrayBuffer());
  }
  if (
    !parts['word/document.xml'] ||
    !parts['[Content_Types].xml'] ||
    !strFromU8(parts['[Content_Types].xml']!).includes('wordprocessingml.document.main+xml')
  )
    throw Error('请选择标准 DOCX 原稿。');
  const settings = parts['word/settings.xml'];
  if (
    settings &&
    /<w:documentProtection\b[^>]*w:enforcement="(?:1|true|on)"/.test(strFromU8(settings))
  )
    throw Error('原稿启用了编辑保护。');
  let xml = strFromU8(parts['word/document.xml']!),
    root = /<w:document\b[^>]*>/.exec(xml)?.[0];
  if (!root) throw Error('原稿包含无法定位的段落。');
  for (const r of replacements)
    xml =
      xml.slice(0, r.start) +
      formatNativeParagraph(xml.slice(r.start, r.end), root, r.sample) +
      xml.slice(r.end);
  parts['word/document.xml'] = strToU8(xml);
  const bytes = await new Promise<Uint8Array>((yes, no) =>
    zip(parts, { level: 4 }, (error, output) => (error ? no(error) : yes(output))),
  );
  return new Blob([new Uint8Array(bytes)], {
    type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  });
}
