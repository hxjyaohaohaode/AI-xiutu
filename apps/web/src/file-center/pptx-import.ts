import {
  canvasFormats,
  documentFonts,
  slideSize,
  writePresentation,
  type CanvasFormat,
  type PlacedPhotoEdit,
  type PresentationDoc,
  type SlideElement,
} from '@ai-xiutu/contracts';
import { readZip, type Item } from './archives';
import type { DocumentDraft, EmbeddedPicture } from './convert';
import { imageInfo } from './image-info';
import { baseName } from './kinds';
import { readSlideMotion } from '../project-files/pptx-motion';

const MiB = 1024 ** 2;
const simplified = '部分对象使用了母版样式、组合、图表或动画，导入后请对照原稿检查。';
const clipped = '部分对象超出可编辑画布，已调整到页内。';
const relationshipTypes = new Set([
  'http://schemas.openxmlformats.org/officeDocument/2006/relationships',
  'http://purl.oclc.org/ooxml/officeDocument/relationships',
]);
const direct = (node: Element | undefined, local: string) =>
  node && Array.from(node.children).find((child) => child.localName === local);
const first = (node: Element | undefined, local: string) =>
  node?.getElementsByTagNameNS('*', local)[0];
const all = (node: Element | undefined, local: string) =>
  Array.from(node?.getElementsByTagNameNS('*', local) ?? []);
const limit = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));
function num(node: Element | undefined, key: string, fallback = 0) {
  const value = node?.getAttribute(key);
  if (!value) return fallback;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}
function ref(node: Element | undefined, key: string) {
  return (
    Array.from(node?.attributes ?? []).find(
      (a) => a.localName === key && relationshipTypes.has(a.namespaceURI ?? ''),
    )?.value ?? ''
  );
}
function rgb(properties: Element | undefined, fallback: string) {
  const value = direct(direct(properties, 'solidFill'), 'srgbClr')?.getAttribute('val') ?? '';
  return /^[a-f\d]{6}$/i.test(value) ? '#' + value.toUpperCase() : fallback;
}
function xmlReader(entries: Map<string, Item>, signal?: AbortSignal) {
  let total = 0;
  return async (name: string) => {
    signal?.throwIfAborted();
    const entry = entries.get(name);
    if (!entry || entry.unavailable) return undefined;
    total += entry.size;
    if (entry.size > 8 * MiB || total > 48 * MiB)
      throw new Error('演示文稿的布局内容过大，请拆分后导入。');
    const raw = await (await entry.blob(signal)).text();
    signal?.throwIfAborted();
    if (/<!DOCTYPE|<!ENTITY/i.test(raw)) throw new Error('演示文稿包含无法读取的 XML 声明。');
    const doc = new DOMParser().parseFromString(raw, 'application/xml');
    if (doc.getElementsByTagName('parsererror').length)
      throw new Error('演示文稿的布局文件不完整。');
    return doc.documentElement;
  };
}
async function relationships(owner: string, xml: ReturnType<typeof xmlReader>) {
  const i = owner.lastIndexOf('/');
  const root = await xml(owner.slice(0, i + 1) + '_rels/' + owner.slice(i + 1) + '.rels');
  const result = new Map<string, string>();
  for (const el of all(root, 'Relationship')) {
    const target = el.getAttribute('Target') ?? '';
    if (
      !target ||
      el.getAttribute('TargetMode')?.toLowerCase() === 'external' ||
      /[\\?#%]|^\/\/|^[\w+.-]+:/.test(target)
    )
      continue;
    const path = new URL(target, 'https://package.invalid/' + owner).pathname.slice(1);
    const id = el.getAttribute('Id');
    if (id && path.startsWith('ppt/')) result.set(id, path);
  }
  return result;
}
function frame(
  transform: Element | undefined,
  cx: number,
  cy: number,
  index: number,
  notes: Set<string>,
) {
  const offset = direct(transform, 'off'),
    extent = direct(transform, 'ext');
  if (!offset || !extent) notes.add(simplified);
  const raw = [
    Math.round((num(offset, 'x', cx * 0.06) * slideSize.width) / cx),
    Math.round(
      (num(offset, 'y', cy * Math.min(0.85, 0.08 + 0.18 * index)) * slideSize.height) / cy,
    ),
    Math.round((num(extent, 'cx', cx * 0.85) * slideSize.width) / cx),
    Math.round((num(extent, 'cy', cy * 0.14) * slideSize.height) / cy),
  ] as const;
  const width = limit(raw[2], 36, slideSize.width),
    height = limit(raw[3], 30, slideSize.height);
  const x = limit(raw[0], 0, slideSize.width - width),
    y = limit(raw[1], 0, slideSize.height - height);
  if (raw.some((n, i) => n !== [x, y, width, height][i])) notes.add(clipped);
  const degrees = Math.round(num(transform, 'rot') / 60000);
  return {
    id: crypto.randomUUID(),
    x,
    y,
    width,
    height,
    rotation: (((degrees % 360) + 540) % 360) - 180,
  };
}
function paragraphText(p: Element) {
  return Array.from(p.children)
    .map((run) => (run.localName === 'br' ? '\n' : (first(run, 't')?.textContent ?? '')))
    .join('');
}
function pictureEdit(shape: Element, transform: Element | undefined, notes: Set<string>) {
  const rect = first(shape, 'srcRect');
  const [x, y, r, b] = ['l', 't', 'r', 'b'].map((key) => num(rect, key) / 100000) as [
    number,
    number,
    number,
    number,
  ];
  const width = 1 - x - r,
    height = 1 - y - b;
  const edit: PlacedPhotoEdit = { version: 1 };
  if (x || y || r || b) {
    if (Math.min(x, y, r, b) >= 0 && width >= 0.02 && height >= 0.02)
      edit.crop = { x, y, width, height };
    else notes.add(simplified);
  }
  if (['1', 'true'].includes(transform?.getAttribute('flipH') ?? '')) edit.flipX = true;
  if (['1', 'true'].includes(transform?.getAttribute('flipV') ?? '')) edit.flipY = true;
  return Object.keys(edit).length > 1 ? { edit } : {};
}

export async function importPptx(
  name: string,
  blob: Blob,
  signal?: AbortSignal,
): Promise<DocumentDraft | null> {
  const { items } = await readZip(blob, '');
  const entries = new Map<string, Item>();
  for (const item of items) {
    const path = item.path.replace(/^\//, '');
    if (entries.has(path)) throw new Error('文件包包含重复部件，无法可靠读取。');
    entries.set(path, item);
  }
  const xml = xmlReader(entries, signal);
  const presentation = await xml('ppt/presentation.xml');
  if (!presentation) return null;
  const slideRefs = await relationships('ppt/presentation.xml', xml);
  const ids = all(direct(presentation, 'sldIdLst'), 'sldId');
  if (!ids.length || ids.length > 50)
    throw new Error('可编辑演示支持 1 至 50 页，请在原文件中拆分后导入。');
  const size = direct(presentation, 'sldSz');
  const cx = num(size, 'cx', 12192000),
    cy = num(size, 'cy', 6858000);
  if (cx <= 0 || cy <= 0) throw new Error('演示文稿的画布尺寸无效。');
  const formats = Object.entries(canvasFormats) as [CanvasFormat, readonly [number, number]][];
  const [canvas, ratio] = formats.reduce((a, b) =>
    Math.abs(a[1][0] / a[1][1] - cx / cy) <= Math.abs(b[1][0] / b[1][1] - cx / cy) ? a : b,
  );
  const notes = new Set<string>();
  if (Math.abs(ratio[0] / ratio[1] - cx / cy) > 0.01) notes.add(clipped);
  const slides: PresentationDoc['slides'] = [];
  const media = new Map<string, EmbeddedPicture>();
  let mediaBytes = 0;
  async function image(path: string | undefined) {
    if (!path || !path.startsWith('ppt/media/')) return;
    const existing = media.get(path);
    if (existing) return existing;
    const item = entries.get(path);
    if (!item || item.unavailable) return;
    if (item.size > 12 * MiB || mediaBytes + item.size > 48 * MiB || media.size >= 32)
      throw new Error('内嵌图片支持最多 32 张、单张 12 MiB、合计 48 MiB，请缩小后导入。');
    const source = await item.blob(signal);
    const info = imageInfo(new Uint8Array(await source.slice(0, MiB).arrayBuffer()));
    if (
      !info ||
      !['PNG', 'JPEG', 'WebP'].includes(info.format) ||
      !info.width ||
      !info.height ||
      info.width * info.height > 64_000_000
    )
      return;
    const ext = info.format === 'JPEG' ? 'jpg' : info.format.toLowerCase();
    const picture = {
      id: crypto.randomUUID(),
      width: info.width,
      height: info.height,
      file: source.slice(0, source.size, 'image/' + info.format.toLowerCase()),
      name: baseName(item.name).slice(0, 180) + '.' + ext,
    };
    media.set(path, picture);
    mediaBytes += source.size;
    return picture;
  }
  for (const entry of ids) {
    const path = slideRefs.get(ref(entry, 'id'));
    const slide = path && /^ppt\/slides\/[^/]+\.xml$/.test(path) ? await xml(path) : undefined;
    if (!slide || !path) throw new Error('演示文稿引用了缺失的幻灯片。');
    const rels = await relationships(path, xml);
    const notesPath = [...rels.values()].find((p) => /^ppt\/notesSlides\/[^/]+\.xml$/.test(p));
    const speaker = notesPath && (await xml(notesPath));
    const speakerText = speaker
      ? all(speaker, 'sp')
          .filter((shape) => first(shape, 'ph')?.getAttribute('type') === 'body')
          .flatMap((shape) => all(direct(shape, 'txBody'), 'p').map(paragraphText))
          .join('\n')
          .trim()
      : '';
    if (speakerText.length > 4000) throw new Error('单页备注超过 4000 字，请缩短后导入。');
    const tree = first(slide, 'spTree');
    if (!tree) throw new Error('演示文稿的布局文件不完整。');
    const targets = new Map<string, string>();
    const elements: SlideElement[] = [];
    let title = '';
    for (const shape of Array.from(tree.children)) {
      if (['nvGrpSpPr', 'grpSpPr', 'extLst'].includes(shape.localName)) continue;
      if (!['sp', 'pic'].includes(shape.localName)) {
        notes.add(simplified);
        continue;
      }
      const before = elements.length;
      const props = direct(shape, 'spPr'),
        transform = direct(props, 'xfrm');
      const box = frame(transform, cx, cy, elements.length, notes);
      if (shape.localName === 'pic') {
        const picture = await image(rels.get(ref(first(shape, 'blip'), 'embed')));
        if (!picture) {
          notes.add('部分图片格式或链接无法导入，请在原稿中嵌入 PNG、JPEG 或 WebP。');
          continue;
        }
        const meta = first(shape, 'cNvPr');
        elements.push({
          ...box,
          kind: 'image',
          fit: 'stretch',
          assetId: picture.id,
          alt: (meta?.getAttribute('descr') || meta?.getAttribute('name') || picture.name).slice(
            0,
            250,
          ),
          ...pictureEdit(shape, transform, notes),
        });
      } else {
        const paragraphs = all(direct(shape, 'txBody'), 'p');
        const text = paragraphs.map(paragraphText).join('\n').trimEnd();
        const geometry = direct(props, 'prstGeom')?.getAttribute('prst');
        if (geometry === 'ellipse' || (geometry === 'rect' && direct(props, 'solidFill'))) {
          elements.push({
            ...box,
            kind: 'shape',
            shape: geometry === 'rect' ? 'rectangle' : 'ellipse',
            color: rgb(props, '#CBD5E1'),
          });
        } else if (geometry && !['rect', 'roundRect'].includes(geometry)) notes.add(simplified);
        if (text) {
          if (text.length > 5000) throw new Error('单个文本框超过 5000 字，请拆分后导入。');
          const style = first(shape, 'rPr') ?? first(shape, 'defRPr');
          const nativeFont = first(style, 'latin')?.getAttribute('typeface');
          const font = documentFonts.find((f) => f === nativeFont) ?? 'Aptos';
          const align = first(shape, 'pPr')?.getAttribute('algn');
          const textSize = limit(Math.round(num(style, 'sz', 2400) / 100), 8, 106);
          elements.push({
            ...box,
            id: crypto.randomUUID(),
            kind: 'text',
            text,
            color: rgb(style, '#1F2937'),
            font,
            size: textSize,
            bold: ['1', 'true'].includes(style?.getAttribute('b') ?? ''),
            align: align === 'ctr' ? 'center' : align === 'r' ? 'right' : 'left',
          });
          if (
            !title ||
            ['title', 'ctrTitle'].includes(first(shape, 'ph')?.getAttribute('type') ?? '')
          )
            title = text.split('\n')[0]!;
        }
      }
      const nativeId = first(shape, 'cNvPr')?.getAttribute('id');
      if (elements.length === before + 1 && nativeId) targets.set(nativeId, elements[before]!.id);
      const lock = first(shape, 'spLocks') ?? first(shape, 'picLocks');
      if (lock?.getAttribute('noMove') === '1' && lock.getAttribute('noResize') === '1') {
        for (const item of elements.slice(before)) item.positionLocked = true;
      }
      if (elements.length > 64) throw new Error('单页超过 64 个可编辑对象，请拆页后导入。');
    }
    const bg = first(slide, 'bgPr');
    slides.push({
      id: crypto.randomUUID(),
      name: (title || '幻灯片 ' + (slides.length + 1)).slice(0, 120),
      background: rgb(bg, '#FFFFFF'),
      ...readSlideMotion(slide, targets, () => notes.add('部分动画或切换超出支持范围，请对照原稿检查。')),
      elements,
      ...(speakerText ? { notes: speakerText } : {}),
      ...(slide.getAttribute('show') === '0' ? { hidden: true } : {}),
    });
  }
  signal?.throwIfAborted();
  const body = writePresentation({ version: 1, canvas, slides });
  if (!body) throw new Error('演示文稿内容超出可编辑范围。');
  return { title: baseName(name), body, notes: [...notes], embeddedPictures: [...media.values()] };
}
