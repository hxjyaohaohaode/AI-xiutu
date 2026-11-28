import type { DocumentWatermark } from '@ai-xiutu/contracts';
import type { ImportedXmlComponent } from 'docx';

const xml = (value: string) => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export function watermarkBackground(mark: DocumentWatermark | undefined) {
  if (!mark) return undefined;
  const angle = mark.direction === 'diagonal' ? -36 : 0;
  const size = Math.min(82, Math.floor(660 / Array.from(mark.text).length));
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 400"><text x="320" y="166" text-anchor="middle" dominant-baseline="central" transform="rotate(${angle} 320 166)" fill="#657780" fill-opacity="${mark.opacity / 100}" font-size="${size}" font-weight="600" font-family="Arial, Microsoft YaHei, sans-serif">${xml(mark.text)}</text></svg>`;
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;
}

/** A native Word text watermark anchored to the repeating page header. */
export function wordWatermark(mark: DocumentWatermark, Component: typeof ImportedXmlComponent) {
  const rotation = mark.direction === 'diagonal' ? 324 : 0;
  const width = Math.min(440, Math.max(55, Array.from(mark.text).length * 34));
  const height = Math.round(Math.min(92, Math.max(14, width * 1.28 / Array.from(mark.text).length)));
  const run = new Component('w:r');
  const picture = new Component('w:pict');
  const shape = new Component('v:shape', {
    id: 'PowerPlusWaterMarkObject1', 'o:spid': '_x0000_s2049', coordsize: '21600,21600', path: 'm0,10800l21600,10800e',
    style: `position:absolute;width:${width}pt;height:${height}pt;rotation:${rotation};z-index:-251654144;mso-position-horizontal:center;mso-position-horizontal-relative:page;mso-position-vertical:center;mso-position-vertical-relative:page`,
    fillcolor: '#657780', stroked: 'f', 'o:allowincell': 'f',
  });
  shape.push(new Component('v:fill', { opacity: Math.round(65536 * mark.opacity / 100) + 'f' }));
  shape.push(new Component('v:path', { textpathok: 't' }));
  shape.push(new Component('v:textpath', { on: 't', fitshape: 't', style: 'font-family:"Arial";font-weight:bold', string: mark.text }));
  picture.push(shape);
  run.push(picture);
  return run;
}
