import {
  writePresentation,
  type OfficeChartSnapshot,
  type PresentationDoc,
} from '@ai-xiutu/contracts';
import { contentBlocks } from '@ai-xiutu/contracts/office-data';
import type { ProjectDocument } from '../lib/types';
import { t } from '../i18n';
import { reportSlides } from './brief-presentation';

type ReportSource = Pick<ProjectDocument, 'id' | 'version' | 'title' | 'body' | 'formatting'>;
const outlineChanged = () => new Error(t('分组或页结构已变，请从新版周报另建演示。'));
const dataEdited = () => new Error(t('演示中的数据已被单独修改，请保留这份演示并从新版周报另建。'));
const chartData = ({ headers, rows, textCells }: OfficeChartSnapshot) =>
  JSON.stringify([headers, rows, textCells ?? []]);
function structure(body: string) {
  const [, , data, , ...appendix] = body.split(/\r?\n\s*\r?\n/);
  const table = data && contentBlocks(data, true)[0];
  return table && table.kind === 'table'
    ? JSON.stringify([table.headers, table.rows.map((row) => row[0]), appendix])
    : undefined;
}

/** Keep the IDs from the first saved deck so moving/reordering a page, moving an object
 * or adding a personal slide cannot redirect an update to a different object. */
export function planReportPresentationUpdate(
  current: PresentationDoc,
  initial: PresentationDoc,
  previous: ReportSource,
  latest: ReportSource,
) {
  if (
    previous.id !== latest.id ||
    current.source?.documentId !== previous.id ||
    initial.source?.documentId !== previous.id ||
    current.source.version !== previous.version ||
    initial.source.version > previous.version ||
    latest.version <= previous.version
  )
    throw outlineChanged();
  const before = reportSlides(previous, false),
    after = reportSlides(latest, false);
  if (
    !before ||
    !after ||
    before.length !== after.length ||
    initial.slides.length < before.length ||
    structure(previous.body) !== structure(latest.body)
  )
    throw outlineChanged();

  const updated = structuredClone(current);
  const examples: { before: string; after: string }[] = [];
  let changed = 0;
  function record(was: string, now: string) {
    changed++;
    if (examples.length < 3 && !examples.some((s) => s.before === was && s.after === now))
      examples.push({ before: was, after: now });
  }
  for (let i = 0; i < before.length; i++) {
    const old = before[i]!,
      next = after[i]!,
      original = initial.slides[i]!;
    const slide = updated.slides.find((item) => item.id === original.id);
    if (
      !slide ||
      old.elements.length !== next.elements.length ||
      original.elements.length !== old.elements.length
    )
      throw outlineChanged();
    for (const [k, was] of old.elements.entries()) {
      const fresh = next.elements[k]!,
        first = original.elements[k]!;
      if (first.kind !== was.kind || fresh.kind !== was.kind) throw outlineChanged();
      const target = slide.elements.find((item) => item.id === first.id);
      if (was.kind === 'text' && fresh.kind === 'text' && was.text !== fresh.text) {
        if (
          !target ||
          target.kind !== 'text' ||
          (target.text !== was.text && target.text !== fresh.text)
        )
          throw dataEdited();
        if (target.text !== fresh.text) record(was.text, fresh.text);
        target.text = fresh.text;
        if (k === 0 && slide.name === old.name) slide.name = next.name;
      } else if (
        was.kind === 'chart' &&
        fresh.kind === 'chart' &&
        chartData(was.chart) !== chartData(fresh.chart)
      ) {
        if (
          !target ||
          target.kind !== 'chart' ||
          target.chart.source ||
          ![chartData(was.chart), chartData(fresh.chart)].includes(chartData(target.chart))
        )
          throw dataEdited();
        // Keep the editor's chart type, palette, axes, title and coordinates.
        const { textCells: _oldCells, ...rest } = target.chart;
        target.chart = {
          ...rest,
          headers: fresh.chart.headers,
          rows: fresh.chart.rows,
          ...(fresh.chart.textCells && { textCells: fresh.chart.textCells }),
        };
        changed++;
      }
    }
    if (old.notes && next.notes && old.notes !== next.notes) {
      if (slide.notes === old.notes) slide.notes = next.notes;
      else if (slide.notes?.includes(old.notes)) {
        const from = slide.notes.indexOf(old.notes);
        if (slide.notes.indexOf(old.notes, from + old.notes.length) !== -1) throw dataEdited();
        slide.notes =
          slide.notes.slice(0, from) + next.notes + slide.notes.slice(from + old.notes.length);
      } else if (
        slide.notes &&
        old.notes.split('\n').some((line) => line && slide.notes!.includes(line)) &&
        !slide.notes.includes(next.notes)
      )
        throw dataEdited();
    }
  }
  updated.source = { documentId: latest.id, version: latest.version };
  const body = writePresentation(updated);
  if (!body) throw new Error(t('演示内容超过保存范围。'));
  return { body, changed, examples };
}
