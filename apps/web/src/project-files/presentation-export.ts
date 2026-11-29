import { canvasFrame, slideSize, type OfficeChartSnapshot, type PresentationDoc } from '@ai-xiutu/contracts';
import { chartSeries, chartThemeStyles, snapshotSvg, snapshotTable } from '@ai-xiutu/contracts/office-data';
import { placedPhotoBlob } from './placed-photo';
import { officePng } from './office-images';
import { addPowerPointMotion } from './pptx-motion';

function nativeSeries(chart: OfficeChartSnapshot) {
  if ((chart.kind !== 'bar' && chart.kind !== 'line') ||
      Object.keys(chart.options ?? {}).some(key => key !== 'animation')) return null;
  const series = chartSeries(snapshotTable(chart));
  if (!series.length || series.length + 1 !== chart.headers.length ||
      series.some(column => column.percent !== series[0]!.percent)) return null;
  const labels = chart.rows.map(row => row[0]!);
  return { percent: series[0]!.percent, values: series.map(column => ({ name: column.name, labels, values: column.values })) };
}

export async function exportPresentation(title: string, presentation: PresentationDoc, resolve?: import('./office-images').OfficeAssetResolver) {
  const { default: PptxGenJS } = await import('pptxgenjs');
  const deck = new PptxGenJS();
  const frame = canvasFrame(presentation.canvas);
  if (presentation.canvas && presentation.canvas !== 'wide') {
    deck.defineLayout({ name: 'WORK', width: frame.width / 120, height: frame.width / (frame.ratio * 120) });
    deck.layout = 'WORK';
  } else deck.layout = 'LAYOUT_WIDE';
  deck.title = title;
  const inches = 7.5 / slideSize.height;
  const vertical = frame.width / frame.ratio / slideSize.height * inches;
  const pictures = new Map<string, Awaited<ReturnType<typeof officePng>>>();
  for (const page of presentation.slides) {
    const slide = deck.addSlide();
    if (page.notes) slide.addNotes(page.notes);
    if (page.hidden) slide.hidden = true;
    slide.background = { color: page.background.slice(1) };
    for (const element of page.elements) {
      const x = element.x * inches,
        y = element.y * vertical;
      const w = element.width * inches,
        h = element.height * vertical;
      const rotate = (element.rotation + 360) % 360;
      if (element.kind === 'text') {
        slide.addText(element.text, {
          x,
          y,
          w,
          h,
          rotate,
          margin: 0,
          valign: 'top',
          align: element.align,
          color: element.color.slice(1),
          bold: element.bold,
          fontFace: element.font,
          fontSize: element.size,
        });
      } else if (element.kind === 'shape') {
        slide.addShape(element.shape === 'ellipse' ? deck.ShapeType.ellipse : deck.ShapeType.rect, {
          x,
          y,
          w,
          h,
          rotate,
          fill: { color: element.color.slice(1) },
          line: { transparency: 100 },
        });
      } else {
        let image;
        if (element.kind === 'chart') {
          // Standard, unrotated charts can carry an editable workbook. Preserve the
          // reference rendering for custom designs the Office chart model cannot express.
          const series = element.rotation === 0 && nativeSeries(element.chart);
          if (series) {
            slide.addChart(element.chart.kind === 'bar' ? deck.ChartType.bar : deck.ChartType.line, series.values, {
              x, y, w, h, barDir: 'col', barGrouping: 'clustered',
              showTitle: true, title: element.chart.title, titleAlign: 'left', titleFontSize: 14,
              showLegend: true, legendPos: 't', legendFontSize: 10, catAxisLabelFontSize: 10, valAxisLabelFontSize: 10,
              chartColors: chartThemeStyles.studio.colors.map(color => color.slice(1)),
              valAxisLabelFormatCode: series.percent ? '0.##%' : 'General',
              chartArea: { fill: { color: 'FFFFFF' } },
            });
            continue;
          }
          image = await officePng(
            new Blob([snapshotSvg(element.chart)], { type: 'image/svg+xml' }),
          );
        } else {
          const key = element.assetId + JSON.stringify(element.edit ?? null);
          image = pictures.get(key);
          if (!image) {
            image = await officePng(await placedPhotoBlob(element.assetId, element.edit, resolve));
            pictures.set(key, image);
          }
        }
        const scale = Math.min(w / image.width, h / image.height);
        const stretch = element.kind === 'image' && element.fit === 'stretch';
        const width = stretch ? w : image.width * scale,
          height = stretch ? h : image.height * scale;
        slide.addImage({
          data: image.url,
          x: x + (w - width) / 2,
          y: y + (h - height) / 2,
          w: width,
          h: height,
          rotate,
          altText: element.kind === 'image' ? element.alt : element.chart.title,
        });
      }
    }
  }
  return addPowerPointMotion((await deck.write({ outputType: 'blob' })) as Blob, presentation);
}
