import { readOfficeBlock, readPresentation, writeOfficeBlock, writePresentation, type OfficeChartSnapshot } from '@ai-xiutu/contracts';
import { createChartSnapshot, officeDataTable } from '@ai-xiutu/contracts/office-data';
import type { ProjectDocument } from '../lib/types';
import { t } from '../i18n';

type Location = { key: string; label: string; chart: OfficeChartSnapshot };

export function chartSourceUpdates(body: string, documents: ProjectDocument[]) {
  const sources = new Map(documents.map(doc => [doc.id, doc]));
  const deck = readPresentation(body);
  const lines = deck ? [] : body.split(/(\r\n|\n|\r)/);
  const locations: Location[] = deck
    ? deck.slides.flatMap(slide => slide.elements.flatMap(el => el.kind === 'chart'
      ? [{ key: el.id, label: slide.name, chart: el.chart }] : []))
    : lines.flatMap((line, i) => {
        const b = readOfficeBlock(line);
        return b?.kind === 'chart' ? [{ key: String(i), label: t('第 {v0} 行', { v0: i / 2 + 1 }), chart: b.chart }] : [];
      });
  const pending = locations.flatMap<{ key:string; label:string; source:string; snapshot: OfficeChartSnapshot | null; error:string; examples:string[]; count:number }>(({ key, label, chart }) => {
    const ref = chart.source;
    const source = ref && sources.get(ref.documentId);
    if (!ref || ref.mode === 'pinned' || !source || source.version <= ref.version) return [];
    const entry = { key, label: label + ' · ' + chart.title, source: source.title + ' · V' + ref.version + ' → V' + source.version };
    try {
      const table = officeDataTable(source.body);
      if (!table) throw new Error(t('来源已不再是表格。'));
      const snapshot = createChartSnapshot(table, chart.title, chart.kind,
        { documentId: source.id, version: source.version }, chart.options);
      if (snapshot.headers.length !== chart.headers.length || !snapshot.headers.every((v,i) => v === chart.headers[i]))
        throw new Error(t('来源表格的列已变化，请重新选择数据并设计图表。'));
      const examples: string[] = [];
      let count = 0;
      for (let r=0; r<Math.max(snapshot.rows.length,chart.rows.length); r++) {
        for (let c=0; c<chart.headers.length; c++) {
          const before=chart.rows[r]?.[c], after=snapshot.rows[r]?.[c];
          if (before === after) continue;
          count++;
          if (examples.length < 5) examples.push((r+2)+' · '+chart.headers[c]+': '+(before ?? '∅')+' → '+(after ?? '∅'));
        }
      }
      return [{ ...entry, snapshot, error: '', examples, count }];
    } catch (cause) {
      return [{ ...entry, snapshot: null, error: cause instanceof Error ? cause.message : t('来源无法更新'), examples: [], count: 0 }];
    }
  });
  if (!pending.length) return null;
  return {
    count: pending.length, details: [...new Set(pending.map(item => item.source))].join('\n'), pending,
    apply(keys = pending.map(item => item.key)) {
      const selected = new Set(keys);
      const changes = new Map<string,OfficeChartSnapshot>();
      for (const item of pending) if (selected.has(item.key)) {
        if (!item.snapshot) throw new Error(item.error);
        changes.set(item.key,item.snapshot);
      }
      if (deck) {
        const next = writePresentation({ ...deck, slides: deck.slides.map(slide => ({ ...slide,
          elements: slide.elements.map(el => el.kind==='chart' && changes.has(el.id) ? { ...el, chart: changes.get(el.id)! } : el) })) });
        if (!next) throw new Error(t('演示内容超过保存范围。'));
        return next;
      }
      return lines.map((line,i) => changes.has(String(i)) ? writeOfficeBlock({ kind:'chart', chart:changes.get(String(i))! }) : line).join('');
    },
  };
}
