import {
  audiencePresentation,
  canvasFrame,
  documentFontCss,
  slideSize,
  type CanvasFormat,
  type PresentationDoc,
  type PresentationSlide,
} from '@ai-xiutu/contracts';
import { chartDataUrl, snapshotSvg } from '@ai-xiutu/contracts/office-data';
import { officePng, type OfficeAssetResolver } from './office-images';
import { placedPhotoBlob } from './placed-photo';

const xml = (s: string) =>
  s.replace(
    /[<>&"']/g,
    (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' })[c]!,
  );
type ImageCache = Map<string, string>;

function wrapText(text: string, width: number, measure: (s: string) => number, maxLines: number) {
  const lines: string[] = [];
  const words = new Intl.Segmenter(undefined, { granularity: 'word' });
  const letters = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
  for (const paragraph of text.split('\n')) {
    let line = '';
    for (const { segment } of words.segment(paragraph)) {
      if (line && measure(line + segment) > width) {
        lines.push(line);
        line = '';
        if (lines.length >= maxLines) return lines;
      }
      if (measure(segment) <= width) {
        line += segment;
        continue;
      }
      for (const { segment: glyph } of letters.segment(segment)) {
        if (line && measure(line + glyph) > width) {
          lines.push(line);
          line = '';
          if (lines.length >= maxLines) return lines;
        }
        line += glyph;
      }
    }
    lines.push(line);
    if (lines.length >= maxLines) break;
  }
  return lines;
}

export async function pageVector(
  slide: PresentationSlide,
  canvas?: CanvasFormat,
  resolve?: OfficeAssetResolver,
  images: ImageCache = new Map(),
) {
  const frame = canvasFrame(canvas),
    heightScale = frame.height / slideSize.height;
  const pieces = [
    '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="' +
      frame.width +
      '" height="' +
      frame.height +
      '" viewBox="0 0 ' +
      frame.width +
      ' ' +
      frame.height +
      '">',
    '<title>' +
      xml(slide.name) +
      '</title><rect width="100%" height="100%" fill="' +
      slide.background +
      '"/>',
  ];
  const context = document.createElement('canvas').getContext('2d');
  if (!context) throw new Error('当前环境无法导出图像。');
  await document.fonts.ready;
  let bytes = 0;
  for (const [index, el] of slide.elements.entries()) {
    const x = el.x,
      y = el.y * heightScale,
      w = el.width,
      h = el.height * heightScale;
    const transform =
      'translate(' + x + ' ' + y + ') rotate(' + el.rotation + ' ' + w / 2 + ' ' + h / 2 + ')';
    pieces.push('<g transform="' + transform + '">');
    if (el.kind === 'shape') {
      pieces.push(
        el.shape === 'ellipse'
          ? '<ellipse cx="' +
              w / 2 +
              '" cy="' +
              h / 2 +
              '" rx="' +
              w / 2 +
              '" ry="' +
              h / 2 +
              '" fill="' +
              el.color +
              '"/>'
          : '<rect width="' + w + '" height="' + h + '" fill="' + el.color + '"/>',
      );
    } else if (el.kind === 'text') {
      const size = (el.size * frame.width) / 960,
        line = size * 1.14,
        font = documentFontCss(el.font);
      context.font = (el.bold ? '700 ' : '400 ') + size + 'px ' + font;
      const mt = context.measureText('Mg汉'),
        ascent = mt.fontBoundingBoxAscent || size * 0.85,
        descent = mt.fontBoundingBoxDescent || size * 0.2;
      const baseline = (line - ascent - descent) / 2 + ascent;
      const lines = wrapText(
        el.text,
        w,
        (s) => context.measureText(s).width,
        Math.ceil(h / line) + 1,
      );
      const anchor = el.align === 'center' ? 'middle' : el.align === 'right' ? 'end' : 'start';
      const left = el.align === 'center' ? w / 2 : el.align === 'right' ? w : 0;
      pieces.push(
        '<defs><clipPath id="clip' +
          index +
          '"><rect width="' +
          w +
          '" height="' +
          h +
          '"/></clipPath></defs><g clip-path="url(#clip' +
          index +
          ')"><text xml:space="preserve" text-anchor="' +
          anchor +
          '" font-size="' +
          size +
          '" font-weight="' +
          (el.bold ? 700 : 400) +
          '" font-family="' +
          xml(font) +
          '" fill="' +
          el.color +
          '">',
      );
      for (const [i, value] of lines.entries())
        pieces.push(
          '<tspan x="' + left + '" y="' + (baseline + i * line) + '">' + xml(value) + '</tspan>',
        );
      pieces.push('</text></g>');
    } else {
      let href: string;
      if (el.kind === 'chart') href = chartDataUrl(snapshotSvg(el.chart));
      else {
        const key = el.assetId + JSON.stringify(el.edit ?? null);
        href =
          images.get(key) ??
          (await officePng(await placedPhotoBlob(el.assetId, el.edit, resolve), 1920)).url;
        if (!images.has(key) && href.length < 10000000 && images.size < 4) images.set(key, href);
      }
      bytes += href.length;
      if (bytes > 40 * 1024 * 1024) throw new Error('页面图片过大，请减少配图。');
      pieces.push(
        '<image width="' +
          w +
          '" height="' +
          h +
          '" preserveAspectRatio="' + (el.kind === 'image' && el.fit === 'stretch' ? 'none' : 'xMidYMid meet') + '" xlink:href="' +
          xml(href) +
          '"><title>' +
          xml(el.kind === 'image' ? el.alt : el.chart.title) +
          '</title></image>',
      );
    }
    pieces.push('</g>');
  }
  pieces.push('</svg>');
  return new Blob(pieces, { type: 'image/svg+xml' });
}

async function raster(svg: Blob, mime: 'image/png' | 'image/jpeg') {
  const url = URL.createObjectURL(svg);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = image.naturalWidth;
    canvas.height = image.naturalHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('当前环境无法导出图像。');
    ctx.drawImage(image, 0, 0);
    return await new Promise<Blob>((yes, no) =>
      canvas.toBlob(
        (value) => (value ? yes(value) : no(new Error('当前环境无法导出图像。'))),
        mime,
        0.94,
      ),
    );
  } finally {
    URL.revokeObjectURL(url);
  }
}

export async function pageImage(
  slide: PresentationSlide,
  canvas: CanvasFormat | undefined,
  type: 'png' | 'svg',
  resolve?: OfficeAssetResolver,
) {
  const svg = await pageVector(slide, canvas, resolve);
  return type === 'svg' ? svg : raster(svg, 'image/png');
}

// Each PDF page embeds one JPEG produced from the same artboard as PNG and SVG.
// Binary offsets are measured from actual Blob byte lengths.
export async function presentationPdf(deck: PresentationDoc, resolve?: OfficeAssetResolver) {
  const slides = audiencePresentation(deck).slides,
    frame = canvasFrame(deck.canvas);
  const width = 960,
    height = width / frame.ratio,
    cache: ImageCache = new Map();
  const parts: BlobPart[] = [],
    offsets = [0];
  let length = 0;
  function append(value: string | Blob) {
    const blob = typeof value === 'string' ? new Blob([value]) : value;
    parts.push(blob);
    length += blob.size;
    if (length > 80 * 1024 * 1024) throw new Error('PDF 超过 80 MiB，请拆分演示或减少配图。');
  }
  function object(id: number, values: (string | Blob)[]) {
    offsets[id] = length;
    append(id + ' 0 obj\n');
    values.forEach(append);
    append('\nendobj\n');
  }
  append('%PDF-1.4\n%âãÏÓ\n');
  object(1, ['<< /Type /Catalog /Pages 2 0 R >>']);
  object(2, [
    '<< /Type /Pages /Count ' +
      slides.length +
      ' /Kids [' +
      slides.map((_, i) => 3 + i * 3 + ' 0 R').join(' ') +
      '] >>',
  ]);
  for (const [i, slide] of slides.entries()) {
    const id = 3 + i * 3,
      image = await raster(await pageVector(slide, deck.canvas, resolve, cache), 'image/jpeg');
    const draw = 'q ' + width + ' 0 0 ' + height.toFixed(5) + ' 0 0 cm /Im0 Do Q\n';
    object(id, [
      '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ' +
        width +
        ' ' +
        height.toFixed(5) +
        '] /Resources << /XObject << /Im0 ' +
        (id + 2) +
        ' 0 R >> >> /Contents ' +
        (id + 1) +
        ' 0 R >>',
    ]);
    object(id + 1, ['<< /Length ' + draw.length + ' >>\nstream\n', draw, 'endstream']);
    object(id + 2, [
      '<< /Type /XObject /Subtype /Image /Width ' +
        frame.width +
        ' /Height ' +
        frame.height +
        ' /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ' +
        image.size +
        ' >>\nstream\n',
      image,
      '\nendstream',
    ]);
  }
  const xref = length;
  append(
    'xref\n0 ' +
      offsets.length +
      '\n0000000000 65535 f \n' +
      offsets
        .slice(1)
        .map((v) => String(v).padStart(10, '0') + ' 00000 n \n')
        .join('') +
      'trailer\n<< /Size ' +
      offsets.length +
      ' /Root 1 0 R >>\nstartxref\n' +
      xref +
      '\n%%EOF\n',
  );
  return new Blob(parts, { type: 'application/pdf' });
}
