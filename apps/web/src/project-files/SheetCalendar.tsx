import { useMemo, useState } from 'react';
import type { SheetView } from '@ai-xiutu/contracts/office-data';
import { getLocale, t } from '../i18n';

const dayMs = 86400000;
const toIso = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** Civil days use UTC. Excel serial 60 names the nonexistent 1900-02-29. */
export function sheetCalendarDay(raw: string): string | null {
  const text = raw.trim();
  const match = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/.exec(text);
  if (match) {
    const y = Number(match[1]),
      m = Number(match[2]),
      d = Number(match[3]);
    if (y < 1000 || m < 1 || m > 12 || d < 1 || d > 31) return null;
    const date = new Date(Date.UTC(y, m - 1, d));
    return date.getUTCMonth() === m - 1 ? toIso(date.getTime()) : null;
  }
  if (!/^\d+(?:\.\d+)?$/.test(text)) return null;
  const serial = Math.floor(Number(text));
  if (serial < 1 || serial === 60 || serial > 2958465) return null;
  return toIso(Date.UTC(1899, 11, 31) + (serial - (serial > 60 ? 1 : 0)) * dayMs);
}

export function SheetCalendar({
  headers,
  rows,
  settings,
  onSettings,
  onOpen,
}: {
  headers: string[];
  rows: { id: number; values: string[] }[];
  settings: SheetView;
  onSettings: (view: SheetView) => void;
  onOpen: (row: number, col: number) => void;
}) {
  const inferred = headers.findIndex((h) => /日期|开始|起始|時間|时间|date|start/i.test(h));
  const start = Math.min(settings.startColumn ?? Math.max(0, inferred), headers.length - 1);
  const end =
    settings.endColumn !== undefined && settings.endColumn < headers.length
      ? settings.endColumn
      : undefined;
  const entries = useMemo(
    () =>
      rows.map((row) => {
        const from = sheetCalendarDay(row.values[start] ?? '');
        const endValue = end === undefined ? '' : (row.values[end] ?? '').trim();
        const until = endValue ? sheetCalendarDay(endValue) : from;
        const valid = !!from && !!until && from <= until;
        return {
          row,
          from,
          until,
          valid,
          title:
            row.values.find((v, i) => v && i !== start && i !== end) ||
            t('第 {v0} 行', { v0: row.id + 1 }),
        };
      }),
    [rows, start, end],
  );
  const initial = entries.find((e) => e.valid)?.from ?? new Date().toLocaleDateString('sv-SE');
  const [month, setMonth] = useState(initial.slice(0, 7));
  const [day, setDay] = useState(initial);
  const [shown, setShown] = useState(50);
  const [year, mm] = month.split('-').map(Number) as [number, number];
  const first = Date.UTC(year, mm - 1, 1);
  const days = new Date(Date.UTC(year, mm, 0)).getUTCDate();
  const offset = (new Date(first).getUTCDay() + 6) % 7;
  const counts = useMemo(() => {
    const values = Array<number>(days + 1).fill(0);
    const last = toIso(first + (days - 1) * dayMs),
      begin = toIso(first);
    for (const { valid, from, until } of entries) {
      if (!valid || !from || !until || from > last || until < begin) continue;
      const lo = from <= begin ? 1 : Number(from.slice(8)),
        hi = until >= last ? days : Number(until.slice(8));
      for (let i = lo; i <= hi; i++) values[i] = (values[i] ?? 0) + 1;
    }
    return values;
  }, [entries, first, days]);
  const selected = entries.filter((e) => e.valid && e.from! <= day && day <= e.until!);
  const undated = entries.filter((e) => !e.valid);
  function selectMonth(value: string) {
    if (!/^[1-9]\d{3}-(?:0[1-9]|1[0-2])$/.test(value)) return;
    setMonth(value);
    setDay(value + '-01');
    setShown(50);
  }
  const weekdays = new Intl.DateTimeFormat(getLocale(), { weekday: 'narrow', timeZone: 'UTC' });
  function rowLink(e: (typeof entries)[number]) {
    return (
      <button
        key={e.row.id}
        type="button"
        className="text-button"
        onClick={() => onOpen(e.row.id, start)}
      >
        {e.title}
      </button>
    );
  }
  return (
    <section className="sheet-calendar" aria-label={t('日历视图')}>
      <div className="inline-actions">
        <label>
          {t('开始日期字段')}
          <select
            aria-label={t('开始日期字段')}
            value={start}
            onChange={(e) => onSettings({ ...settings, startColumn: Number(e.target.value) })}
          >
            {headers.map((h, i) => (
              <option key={i} value={i}>
                {h}
              </option>
            ))}
          </select>
        </label>
        <label>
          {t('结束日期字段')}
          <select
            aria-label={t('结束日期字段')}
            value={end ?? ''}
            onChange={(e) =>
              onSettings({
                ...settings,
                endColumn: e.target.value === '' ? undefined : Number(e.target.value),
              })
            }
          >
            <option value="">{t('仅开始日期')}</option>
            {headers.map((h, i) => (
              <option key={i} value={i}>
                {h}
              </option>
            ))}
          </select>
        </label>
        <label>
          {t('查看月份')}
          <input
            type="month"
            aria-label={t('查看月份')}
            min="1000-01"
            max="9999-12"
            value={month}
            onChange={(e) => selectMonth(e.target.value)}
          />
        </label>
      </div>
      <div className="sheet-calendar-days">
        {Array.from({ length: 7 }, (_, i) => (
          <span key={'w' + i}>{weekdays.format(Date.UTC(2024, 0, i + 1))}</span>
        ))}
        {Array.from({ length: offset }, (_, i) => (
          <i key={'space' + i} aria-hidden />
        ))}
        {Array.from({ length: days }, (_, i) => {
          const date = toIso(first + i * dayMs),
            n = counts[i + 1] ?? 0;
          return (
            <button
              type="button"
              key={date}
              aria-label={t('{v0}，{v1} 条记录', { v0: date, v1: n })}
              aria-pressed={day === date}
              onClick={() => {
                setDay(date);
                setShown(50);
              }}
            >
              <span>{i + 1}</span>
              {n > 0 && <small>{n}</small>}
            </button>
          );
        })}
      </div>
      <div className="sheet-calendar-list" aria-live="polite">
        <strong>{day}</strong>
        {selected.length ? selected.slice(0, shown).map(rowLink) : <span>{t('当天没有记录')}</span>}
        {selected.length > shown && (
          <button className="text-button" type="button" onClick={() => setShown((n) => n + 50)}>
            {t('加载更多')}
          </button>
        )}
      </div>
      {undated.length > 0 && (
        <details>
          <summary>{t('待核对日期（{v0}）', { v0: undated.length })}</summary>
          <div className="sheet-calendar-list">
            {undated.slice(0, shown).map(rowLink)}
            {undated.length > shown && (
              <button type="button" className="text-button" onClick={() => setShown((n) => n + 50)}>
                {t('加载更多')}
              </button>
            )}
          </div>
        </details>
      )}
    </section>
  );
}
