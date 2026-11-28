import {
  readOfficeBlock,
  readPresentation,
  writeOfficeBlock,
  writePresentation,
  type OfficeChartSnapshot,
} from '@ai-xiutu/contracts';
import { createChartSnapshot, officeDataTable } from '@ai-xiutu/contracts/office-data';
import type { ProjectDocument } from '../lib/types';
import { t } from '../i18n';

export function chartSourceUpdates(body: string, documents: ProjectDocument[]) {
  const sources = new Map(documents.map((doc) => [doc.id, doc]));
  const deck = readPresentation(body);
  const lines = deck ? [] : body.split(/(\r\n|\n|\r)/);
  const charts = deck
    ? deck.slides.flatMap((slide) =>
        slide.elements.flatMap((el) => (el.kind === 'chart' ? [el.chart] : [])),
      )
    : lines.flatMap((line) => {
        const block = readOfficeBlock(line);
        return block?.kind === 'chart' ? [block.chart] : [];
      });
  const newer = (chart: OfficeChartSnapshot) => {
    const doc = chart.source && sources.get(chart.source.documentId);
    return doc && doc.version > chart.source!.version ? doc : undefined;
  };
  const pending = charts.filter((chart) => newer(chart));
  if (!pending.length) return null;
  function update(chart: OfficeChartSnapshot) {
    const doc = newer(chart);
    if (!doc) return chart;
    const table = officeDataTable(doc.body);
    if (table) {
      const snapshot = createChartSnapshot(
        table,
        chart.title,
        chart.kind,
        { documentId: doc.id, version: doc.version },
        chart.options,
      );
      if (
        snapshot.headers.length === chart.headers.length &&
        snapshot.headers.every((name, index) => name === chart.headers[index])
      )
        return snapshot;
    }
    throw new Error(t('来源表格的列已变化，请重新选择数据并设计图表。'));
  }
  return {
    count: pending.length,
    details: [
      ...new Set(
        pending.map((chart) => {
          const doc = newer(chart)!;
          return doc.title + ' · V' + chart.source!.version + ' → V' + doc.version;
        }),
      ),
    ].join('\n'),
    apply() {
      if (deck) {
        const next = writePresentation({
          ...deck,
          slides: deck.slides.map((slide) => ({
            ...slide,
            elements: slide.elements.map((el) =>
              el.kind === 'chart' ? { ...el, chart: update(el.chart) } : el,
            ),
          })),
        });
        if (!next) throw new Error(t('演示内容超过保存范围。'));
        return next;
      }
      return lines
        .map((line) => {
          const block = readOfficeBlock(line);
          return block?.kind === 'chart' && newer(block.chart)
            ? writeOfficeBlock({ kind: 'chart', chart: update(block.chart) })
            : line;
        })
        .join('');
    },
  };
}
