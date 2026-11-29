import {
  documentFontCss,
  audiencePresentation, canvasFrame, slideSize,
  type PresentationDoc,
  type SlideElement,
} from '@ai-xiutu/contracts';
import { chartDataUrl, snapshotSvg } from '@ai-xiutu/contracts/office-data';
import { getLocale, t } from '../i18n';
import { placedPhotoBlob } from './placed-photo';
import { officePng } from './office-images';

const entities: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};
const escape = (value: string) => value.replace(/[&<>"']/g, (char) => entities[char]!);
const stylesheet = `
*{box-sizing:border-box}html{scroll-padding-top:1rem}body{margin:0;background:#eef1ed;color:#172d2f;font:16px/1.55 system-ui,sans-serif}
header,main{max-width:76rem;margin:auto;padding:0 clamp(1rem,4vw,3rem)}header{padding-block:clamp(2rem,7vw,5rem) 1.5rem}
h1{margin:0 0 .8rem;font:650 clamp(2.1rem,5.8vw,4.6rem)/1.08 system-ui,sans-serif;letter-spacing:-.045em;overflow-wrap:anywhere}
nav{display:flex;gap:.4rem 1.2rem;flex-wrap:wrap}a,summary,label{color:#215c53}a{text-underline-offset:.22em}a:focus-visible,summary:focus-visible,label:focus-visible{outline:2px solid currentColor;outline-offset:3px}
section{margin:0 0 clamp(1.25rem,3vw,2.5rem);scroll-margin-top:1rem}.canvas{position:relative;container-type:inline-size;aspect-ratio:var(--ratio,16/9);overflow:hidden;background:var(--bg);border-radius:.45rem;box-shadow:0 3px 20px #19322b13}
.obj{position:absolute;left:var(--x);top:var(--y);width:var(--w);height:var(--h);transform:rotate(var(--r));margin:0}
.text{white-space:pre-wrap;overflow-wrap:anywhere;color:var(--ink);font:var(--weight) var(--size)/1.16 var(--font);text-align:var(--align)}
.shape{background:var(--ink);border-radius:var(--radius)}.visual img{width:100%;height:100%;object-fit:contain;display:block}
.data{min-width:0;max-width:100%;padding:.6rem .15rem}.data>div{overflow:auto}summary{width:fit-content;cursor:pointer}
table{border-collapse:collapse;font-variant-numeric:tabular-nums;font-size:.9rem;margin:.55rem 0}th,td{padding:.3rem .75rem;text-align:start;border-bottom:1px solid #cad4cd}
.reader,.reader-label{display:none}.visually-hidden{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}
@media(max-width:640px){header{padding-top:2rem}nav{gap:.3rem 1rem}.reader-label{display:inline-flex;align-items:center;min-height:44px;cursor:pointer;text-decoration:underline}
.reader{display:block;position:absolute;opacity:0;width:1px;height:1px}.reader:focus-visible~header .reader-label{outline:2px solid currentColor}
.reader:not(:checked)~main .canvas{display:grid;gap:.9rem;padding:1.15rem;aspect-ratio:auto;background:white}
.reader:not(:checked)~main .obj{position:static;width:auto;height:auto;transform:none;text-align:start}
.reader:not(:checked)~main .text{color:#172d2f;font-family:system-ui,sans-serif;font-size:1rem;line-height:1.55}
.reader:not(:checked)~main .text[data-bold=true]{font-size:1.35rem;line-height:1.25}
.reader:not(:checked)~main .canvas:has(.text,.visual) .shape{display:none}
.reader:not(:checked)~main .canvas:not(:has(.text,.visual)){display:block;aspect-ratio:var(--ratio,16/9);background:var(--bg)}
.reader:not(:checked)~main .canvas:not(:has(.text,.visual)) .shape{position:absolute;left:var(--x);top:var(--y);width:var(--w);height:var(--h);transform:rotate(var(--r))}
.reader:not(:checked)~main .visual img{height:auto;max-height:65vh}.reader:checked~header .reader-label{font-weight:700}}
@media print{nav,.reader-label{display:none}body{background:white}.canvas,section{break-inside:avoid;print-color-adjust:exact}}
`;

export async function presentationWebpage(title: string, deck: PresentationDoc, resolve?: import('./office-images').OfficeAssetResolver) {
  if (deck.site) return (await import('./site-webpage')).siteWebpage(title,deck,deck.site,resolve);
  const pictures = new Map<string, string>();
  let length = 0;
  const limit = 40 * 1024 * 1024;
  function budget(markup: string) {
    length += markup.length;
    if (length > limit) throw new Error(t('网页文件超过 40 MiB，请拆分演示或减少配图。'));
    return markup;
  }
  const sections: string[] = [],
    links: string[] = [];
  const ratio = canvasFrame(deck.canvas).ratio;
  for (const [index, slide] of audiencePresentation(deck).slides.entries()) {
    const id = 'page-' + (index + 1),
      label = escape(slide.name || t('幻灯片') + ' ' + (index + 1));
    links.push(`<a href="#${id}">${label}</a>`);
    const objects: string[] = [],
      tables: string[] = [];
    for (const el of slide.elements) {
      const pct = (value: number, total: number) => ((value * 100) / total).toFixed(4) + '%';
      const geometry = `--x:${pct(el.x, slideSize.width)};--y:${pct(el.y, slideSize.height)};--w:${pct(el.width, slideSize.width)};--h:${pct(el.height, slideSize.height)};--r:${el.rotation}deg`;
      if (el.kind === 'text') {
        const style = `${geometry};--ink:${el.color};--font:${escape(documentFontCss(el.font))};--weight:${el.bold ? 700 : 400};--size:${el.size / 9.6}cqw;--align:${el.align}`;
        objects.push(
          budget(
            `<p class="obj text" data-bold="${el.bold}" style="${style}">${escape(el.text)}</p>`,
          ),
        );
      } else if (el.kind === 'shape') {
        objects.push(
          budget(
            `<div class="obj shape" aria-hidden="true" style="${geometry};--ink:${el.color};--radius:${el.shape === 'ellipse' ? '50%' : '0'}"></div>`,
          ),
        );
      } else {
        let src: string, alt: string;
        if (el.kind === 'chart') {
          src = chartDataUrl(snapshotSvg(el.chart));
          alt = el.chart.title;
          if (!el.chart.options?.hidden?.length) tables.push(budget(chartTable(el)));
        } else {
          const key = el.assetId + JSON.stringify(el.edit ?? null);
          const existing = pictures.get(key);
          src = existing ?? (await officePng(await placedPhotoBlob(el.assetId, el.edit, resolve), 1920)).url;
          pictures.set(key, src);
          alt = el.alt;
        }
        objects.push(
          budget(
            `<figure class="obj visual" style="${geometry}"><img src="${escape(src)}" alt="${escape(alt)}"></figure>`,
          ),
        );
      }
    }
    sections.push(
      `<section id="${id}" aria-labelledby="heading-${id}"><h2 class="visually-hidden" id="heading-${id}">${label}</h2><div class="canvas" style="--bg:${slide.background};--ratio:${ratio}">${objects.join('')}</div>${tables.join('')}</section>`,
    );
  }
  const html = `<!doctype html><html lang="${getLocale()}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'"><title>${escape(title)}</title><style>${stylesheet}</style></head><body><input id="layout" class="reader" type="checkbox"><header><h1>${escape(title)}</h1><nav aria-label="${escape(t('目录'))}">${links.join('')}</nav><label class="reader-label" for="layout">${escape(t('显示原始排版'))}</label></header><main>${sections.join('')}</main></body></html>`;
  const file = new Blob([html], { type: 'text/html;charset=utf-8' });
  if (file.size > limit) throw new Error(t('网页文件超过 40 MiB，请拆分演示或减少配图。'));
  return file;
}

function chartTable(el: Extract<SlideElement, { kind: 'chart' }>) {
  const { headers, rows, title } = el.chart;
  const cells = (values: string[], tag: 'th' | 'td') =>
    values.map((value) => `<${tag}>${escape(value)}</${tag}>`).join('');
  return `<details class="data"><summary>${escape(t('查看图表数据'))} · ${escape(title)}</summary><div><table><thead><tr>${cells(headers, 'th')}</tr></thead><tbody>${rows.map((row) => '<tr>' + cells(row, 'td') + '</tr>').join('')}</tbody></table></div></details>`;
}
