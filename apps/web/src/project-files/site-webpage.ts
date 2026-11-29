import { audiencePresentation, documentFontCss, type PresentationDoc } from '@ai-xiutu/contracts';
import { chartDataUrl, snapshotSvg } from '@ai-xiutu/contracts/office-data';
import { getLocale, t } from '../i18n';
import { placedPhotoBlob } from './placed-photo';
import { officePng, type OfficeAssetResolver } from './office-images';
const enc = (s: string) =>
  s.replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!,
  );

export async function siteWebpage(
  title: string,
  deck: PresentationDoc,
  site: NonNullable<PresentationDoc['site']>,
  resolve?: OfficeAssetResolver,
) {
  const slides = audiencePresentation(deck).slides,
    links: string[] = [],
    sections: string[] = [],
    cache = new Map<string, string>();
  const ids = new Set(slides.map((s) => '#slide-' + s.id));
  let bytes = 0;
  for (const page of slides) {
    const id = 'slide-' + page.id,
      label = enc(page.name);
    links.push('<a href="#' + id + '">' + label + '</a>');
    const nodes: string[] = [];
    for (const item of page.elements) {
      if (item.kind === 'text') {
        const tag = item.bold && item.size >= 24 ? 'h3' : 'p';
        nodes.push(
          '<' +
            tag +
            ' style="--size:' +
            Math.min(64, Math.max(12, item.size)) +
            'px;text-align:' +
            item.align +
            ';color:' +
            item.color +
            ';font-weight:' +
            (item.bold ? 700 : 400) +
            '">' +
            enc(item.text) +
            '</' +
            tag +
            '>',
        );
      } else if (item.kind === 'shape') {
        nodes.push(
          '<div class="decoration" aria-hidden="true" style="width:' +
            Math.min(100, item.width / 16) +
            '%;background:' +
            item.color +
            ';border-radius:' +
            (item.shape === 'ellipse' ? '100%' : '0') +
            '"></div>',
        );
      } else {
        let src: string;
        const alt = item.kind === 'chart' ? item.chart.title : item.alt;
        if (item.kind === 'chart') src = chartDataUrl(snapshotSvg(item.chart));
        else {
          const key = item.assetId + JSON.stringify(item.edit ?? null);
          src =
            cache.get(key) ??
            (await officePng(await placedPhotoBlob(item.assetId, item.edit, resolve), 1920)).url;
          if (cache.size < 6) cache.set(key, src);
        }
        bytes += src.length;
        if (bytes > 40 * 1024 * 1024)
          throw new Error(t('网页文件超过 40 MiB，请拆分演示或减少配图。'));
        nodes.push('<figure><img src="' + enc(src) + '" alt="' + enc(alt) + '"></figure>');
        if (item.kind === 'chart' && !item.chart.options?.hidden?.length) {
          const cells = (data: string[], tag: string) =>
            '<tr>' +
            data.map((v) => '<' + tag + '>' + enc(v) + '</' + tag + '>').join('') +
            '</tr>';
          nodes.push(
            '<details><summary>' +
              enc(t('查看图表数据')) +
              '</summary><div class="scroll"><table><thead>' +
              cells(item.chart.headers, 'th') +
              '</thead><tbody>' +
              item.chart.rows.map((row) => cells(row, 'td')).join('') +
              '</tbody></table></div></details>',
          );
        }
      }
    }
    const action = page.action;
    if (action && (!action.href.startsWith('#') || ids.has(action.href)))
      nodes.push(
        '<a class="action" rel="noreferrer" href="' +
          enc(action.href) +
          '">' +
          enc(action.label) +
          '</a>',
      );
    sections.push(
      '<section id="' +
        id +
        '" style="background:' +
        page.background +
        '"><h2>' +
        label +
        '</h2><div class="content">' +
        nodes.join('') +
        '</div></section>',
    );
  }
  const css =
    '*{box-sizing:border-box}html{scroll-padding-top:2rem}body{margin:0;color:#1f302e;background:' +
    site.background +
    ';font:16px/1.55 ' +
    documentFontCss(site.font) +
    '}header,main{width:min(calc(100% - 2rem),' +
    site.width +
    'px);margin:auto}header{padding:clamp(2rem,8vw,6rem) 0 1.5rem}h1,h2,h3,p,figure{margin:0}h1{line-height:1.03;font-size:clamp(2.4rem,7vw,5rem)}h2{line-height:1.15;font-size:clamp(1.45rem,3.4vw,2.4rem)}nav{display:flex;flex-wrap:wrap;gap:.5rem 1.1rem;margin-top:1.2rem}a,summary{color:' +
    site.accent +
    '}a:focus-visible,summary:focus-visible{outline:3px solid currentColor;outline-offset:3px}main{display:grid;gap:clamp(.8rem,2vw,1.5rem);padding-bottom:3rem}section{min-width:0;padding:clamp(1rem,3.4vw,2.4rem);border:1px solid #0002;border-radius:12px;scroll-margin-top:1rem}.content{display:grid;align-content:start;gap:1rem;margin-top:1rem}.content>*{min-width:0}.content p,.content h3{font-size:clamp(1rem,3vw,var(--size));line-height:1.3;white-space:pre-wrap;overflow-wrap:anywhere}.content img{display:block;width:100%;height:auto;max-height:75vh;object-fit:contain}.decoration{height:.55rem}.scroll{overflow:auto}table{border-collapse:collapse}th,td{text-align:start;padding:.25rem .6rem;border-bottom:1px solid #0002}.action{display:inline-flex;align-items:center;justify-self:start;min-height:44px;border:1px solid currentColor;border-radius:.45rem;padding:.3rem .85rem;text-decoration:none}.action:hover{text-decoration:underline}@media(min-width:720px){main.cards{grid-template-columns:repeat(2,minmax(0,1fr))}main.split .content{grid-template-columns:repeat(2,minmax(0,1fr))}main.split .content>:only-child{grid-column:1/-1}}@media print{nav{display:none}section{break-inside:avoid}}';
  const html =
    '<!doctype html><html lang="' +
    getLocale() +
    '"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; img-src data:; style-src \'unsafe-inline\'; base-uri \'none\'; form-action \'none\'"><title>' +
    enc(title) +
    '</title><style>' +
    css +
    '</style></head><body><header><h1>' +
    enc(title) +
    '</h1>' +
    (site.navigation
      ? '<nav aria-label="' + enc(t('目录')) + '">' + links.join('') + '</nav>'
      : '') +
    '</header><main class="' +
    site.layout +
    '">' +
    sections.join('') +
    '</main></body></html>';
  const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
  if (blob.size > 40 * 1024 * 1024)
    throw new Error(t('网页文件超过 40 MiB，请拆分演示或减少配图。'));
  return blob;
}
