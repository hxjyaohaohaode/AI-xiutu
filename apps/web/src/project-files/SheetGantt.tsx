import { useMemo, useState } from 'react';
import type { SheetView } from '@ai-xiutu/contracts/office-data';
import { t } from '../i18n';
import { sheetCalendarDay } from './SheetCalendar';

const dayMs = 86400000;
export function sheetSchedule(
  rows: { id: number; values: string[] }[],
  task: number,
  start: number,
  end?: number,
  dependency?: number,
) {
  const jobs = rows.map((r) => {
    const name = r.values[task]?.trim() ?? '',
      from = sheetCalendarDay(r.values[start] ?? '');
    const rawEnd = end === undefined ? '' : r.values[end]?.trim();
    const until = rawEnd ? sheetCalendarDay(rawEnd) : from;
    const parents =
      dependency === undefined
        ? []
        : [
            ...new Set(
              (r.values[dependency] ?? '')
                .split(/[,，、;；\n]/)
                .map((s) => s.trim())
                .filter(Boolean),
            ),
          ];
    const first = from ? Date.parse(from) / dayMs : NaN,
      last = until ? Date.parse(until) / dayMs : NaN;
    return {
      row: r.id,
      name,
      from,
      until,
      first,
      last,
      days: last - first + 1,
      parents,
      issues: new Set<string>(),
    };
  });
  const keys = new Map<string, typeof jobs>();
  for (const job of jobs) {
    const list = keys.get(job.name) ?? [];
    list.push(job);
    keys.set(job.name, list);
  }
  const state = new Map<number, 'active' | 'done'>(),
    chain: typeof jobs = [];
  function visit(job: (typeof jobs)[number]) {
    if (state.get(job.row) === 'done') return;
    if (state.get(job.row) === 'active') {
      for (const hit of chain.slice(chain.indexOf(job))) hit.issues.add('循环依赖');
      return;
    }
    state.set(job.row, 'active');
    chain.push(job);
    if (!job.name || keys.get(job.name)!.length > 1) job.issues.add('任务标识缺失或重复');
    if (!(job.days >= 1)) job.issues.add('起止日期无效');
    for (const key of job.parents) {
      const found = keys.get(key);
      if (found?.length !== 1) {
        job.issues.add('前置任务无法唯一定位');
        continue;
      }
      const parent = found[0]!;
      if (job.first <= parent.last) job.issues.add('开始日早于前置任务完成后的首日');
      visit(parent);
    }
    chain.pop();
    state.set(job.row, 'done');
  }
  jobs.forEach(visit);
  return jobs;
}

export function SheetGantt({
  headers,
  rows,
  settings,
  onSettings,
  onOpen,
}: {
  headers: string[];
  rows: { id: number; values: string[] }[];
  settings: SheetView;
  onSettings: (s: SheetView) => void;
  onOpen: (row: number, col: number) => void;
}) {
  const index = (current: number | undefined, match: RegExp, fallback: number) =>
    current !== undefined && current < headers.length
      ? current
      : headers.findIndex((h) => match.test(h)) === -1
        ? fallback
        : headers.findIndex((h) => match.test(h));
  const task = index(settings.taskColumn, /任务|事项|名称|task|name/i, 0);
  const start = index(settings.startColumn, /开始|日期|start|date/i, 0);
  const end = index(settings.endColumn, /结束|截止|due|finish|end/i, -1);
  const dependency =
    settings.dependencyColumn === -1
      ? -1
      : index(settings.dependencyColumn, /前置|依赖|depend|predecess/i, -1);
  const jobs = useMemo(
    () =>
      sheetSchedule(
        rows,
        task,
        start,
        end < 0 ? undefined : end,
        dependency < 0 ? undefined : dependency,
      ),
    [rows, task, start, end, dependency],
  );
  const valid = jobs.filter((j) => j.days >= 1),
    lo = Math.min(...valid.map((j) => j.first)),
    hi = Math.max(...valid.map((j) => j.last));
  const [selected, select] = useState<number | null>(null),
    [limit, more] = useState(80);
  const current = jobs.find((j) => j.row === selected),
    span = hi - lo + 1;
  const date = (day: number) => new Date(day * dayMs).toISOString().slice(0, 10);
  const columns = [
    ['taskColumn', '任务标识字段', task],
    ['startColumn', '开始日期字段', start],
    ['endColumn', '结束日期字段', end],
    ['dependencyColumn', '前置任务字段', dependency],
  ] as const;
  return (
    <section className="sheet-gantt" aria-label={t('甘特视图')}>
      <details>
        <summary>{t('任务字段设置')}</summary>
        <div className="form-question-fields">
          {columns.map(([key, label, col]) => (
            <label key={key}>
              {t(label)}
              <select
                aria-label={t(label)}
                value={col}
                onChange={(e) => onSettings({ ...settings, [key]: Number(e.target.value) })}
              >
                {(col < 0 || key === 'dependencyColumn') && (
                  <option value={-1}>{t('未指定')}</option>
                )}
                {headers.map((h, i) => (
                  <option key={i} value={i}>
                    {h}
                  </option>
                ))}
              </select>
            </label>
          ))}
        </div>
      </details>
      {valid.length > 0 && (
        <div className="gantt-scale" aria-label={t('时间范围')}>
          <span>{date(lo)}</span>
          <span>{date(hi)}</span>
        </div>
      )}
      <ol className="gantt-rows">
        {jobs.slice(0, limit).map((job) => (
          <li key={job.row}>
            <button
              type="button"
              aria-pressed={selected === job.row}
              onClick={() => select(job.row)}
            >
              <span>{job.name || t('第 {v0} 行', { v0: job.row + 1 })}</span>
              <span className="gantt-track">
                {job.days >= 1 && (
                  <i
                    style={{
                      insetInlineStart: (100 * (job.first - lo)) / span + '%',
                      width: (100 * job.days) / span + '%',
                    }}
                  />
                )}
              </span>
              <small>
                {job.days >= 1 ? t('{v0} 天', { v0: job.days }) : '—'}
                {job.issues.size > 0 && ' ⚠'}
              </small>
            </button>
          </li>
        ))}
      </ol>
      {jobs.length > limit && (
        <button type="button" className="text-button" onClick={() => more(limit + 80)}>
          {t('加载更多')}
        </button>
      )}
      {current && (
        <div className="gantt-focus" aria-live="polite">
          <strong>{current.name}</strong>
          {current.from && current.until && (
            <span>
              {current.from} — {current.until}
            </span>
          )}
          {current.parents.length > 0 && (
            <div>
              {t('前置任务')}{' '}
              {current.parents.map((key) => {
                const parent = jobs.filter((j) => j.name === key);
                return parent.length === 1 ? (
                  <button
                    key={key}
                    type="button"
                    className="text-button"
                    onClick={() => {
                      select(parent[0]!.row);
                      more(Math.max(limit, jobs.indexOf(parent[0]!) + 1));
                    }}
                  >
                    {key}
                  </button>
                ) : (
                  <span key={key}>{key} </span>
                );
              })}
            </div>
          )}
          {[...current.issues].map((issue) => (
            <small key={issue}>{t(issue)}</small>
          ))}
          <button type="button" className="text-button" onClick={() => onOpen(current.row, start)}>
            {t('定位源记录')}
          </button>
        </div>
      )}
      {!jobs.length && <p>{t('没有符合条件的记录')}</p>}
    </section>
  );
}
