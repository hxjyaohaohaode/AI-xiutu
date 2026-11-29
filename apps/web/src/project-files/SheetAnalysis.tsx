import { useEffect, useMemo, useRef, useState } from 'react';
import {
  analyzeSheet,
  calculatedTable,
  pivotFunctions,
  pivotNames,
  pivotSpecSchema,
  pivotValue,
  type DataTable,
  type PivotSpec,
  type PivotCell,
} from '@ai-xiutu/contracts/office-data';
import { Modal } from '../components/Ui';
import { t } from '../i18n';
import { api, errorMessage, jsonRequest } from '../lib/api';
import { secureUuid } from '../lib/uuid';
import type { ProjectDocument } from '../lib/types';
import type { FormDestination } from './SheetForm';

type ReportLink = {
  id: string;
  title: string;
  version: number;
  sourceId: string;
  sourceTitle: string;
  sourceVersion: number;
  currentSourceVersion: number;
  definition: PivotSpec;
};
type Destination = Pick<FormDestination, 'documentId' | 'version' | 'actorId'>;
export function SheetAnalysis({
  table,
  title,
  destination,
  readOnly,
  close,
  openReport,
  openRecord,
  initialSpec,
}: {
  table: DataTable;
  title: string;
  destination?: Destination;
  readOnly: boolean;
  close: () => void;
  openReport?: (id: string) => void;
  openRecord: (row: number, col: number, spec: PivotSpec) => void;
  initialSpec?: PivotSpec;
}) {
  const headers = table.headers,
    fields = headers.filter((s, i) => headers.indexOf(s) === i && headers.lastIndexOf(s) === i);
  const [spec, setSpec] = useState<PivotSpec>(
    initialSpec ?? {
      row: fields[0] ?? '',
      op: 'count',
      grain: 'value',
      order: 'source',
    },
  );
  const display = useMemo(() => calculatedTable(table), [table]);
  const [name, setName] = useState((title.slice(0, 108) + ' · ' + t('汇总周报')).slice(0, 120));
  const [reports, setReports] = useState<ReportLink[]>([]),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false);
  const [drill, setDrill] = useState<{ label: string; cell: PivotCell } | null>(null);
  const fence = useRef(0),
    submitting = useRef(false),
    receipt = useRef({ key: '', id: '' });
  const docId = destination?.documentId,
    revision = destination?.version;
  useEffect(() => {
    const serial = ++fence.current;
    setReports([]);
    setError('');
    if (docId)
      void api<{ reports: ReportLink[] }>('/documents/' + docId + '/summary-reports')
        .then((r) => {
          if (serial === fence.current) setReports(r.reports.filter((x) => x.sourceId === docId));
        })
        .catch((e) => {
          if (serial === fence.current) setError(errorMessage(e));
        });
    return () => {
      fence.current++;
    };
  }, [docId, revision]);
  const analysis = useMemo(() => {
    if (!pivotSpecSchema.safeParse(spec).success)
      return { error: t('请选择有效的统计字段与日期范围。') };
    try {
      return { value: analyzeSheet(table, spec) };
    } catch (e) {
      return { error: t(errorMessage(e)) };
    }
  }, [table, spec]);
  function change(patch: Partial<PivotSpec>) {
    setSpec((v) => ({ ...v, ...patch }));
    setDrill(null);
    setError('');
  }
  function assign(role: 'row' | 'column' | 'value' | 'filter', s: string) {
    if (role === 'filter') change({ filter: s ? { field: s, equals: '' } : undefined });
    else if (role === 'row')
      change({ row: s, ...(s === spec.column ? { column: undefined } : {}) });
    else if (role === 'column') change({ column: s || undefined });
    else
      change({ value: s || undefined, op: s ? (spec.op === 'count' ? 'sum' : spec.op) : 'count' });
  }
  function dimension(
    role: 'row' | 'column' | 'value' | 'filter',
    label: string,
    current: string,
    optional = false,
  ) {
    return (
      <label
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          const field = e.dataTransfer.getData('application/x-sheet-field');
          if (fields.includes(field) && !(role === 'column' && field === spec.row))
            assign(role, field);
        }}
      >
        {t(label)}
        <select
          aria-label={t(label)}
          value={current}
          onChange={(e) => assign(role, e.target.value)}
        >
          {optional && <option value="">{t('无')}</option>}
          {fields
            .filter((f) => role !== 'column' || f !== spec.row)
            .map((f) => (
              <option key={f}>{f}</option>
            ))}
        </select>
      </label>
    );
  }
  async function createReport() {
    if (!destination || !openReport || !analysis.value || submitting.current || !name.trim())
      return;
    submitting.current = true;
    setBusy(true);
    setError('');
    const stamp = fence.current,
      key = JSON.stringify([docId, revision, spec, name.trim()]);
    if (receipt.current.key !== key) receipt.current = { key, id: secureUuid() };
    try {
      const result = await api<{ document: ProjectDocument }>(
        '/documents/' + docId + '/summary-reports',
        jsonRequest('POST', {
          expectedVersion: revision,
          definition: spec,
          title: name.trim(),
          requestId: receipt.current.id,
        }),
      );
      if (fence.current === stamp) openReport(result.document.id);
    } catch (e) {
      if (fence.current === stamp) setError(errorMessage(e));
    } finally {
      submitting.current = false;
      if (fence.current === stamp) setBusy(false);
    }
  }
  const result = analysis.value;
  const showCell = (c: PivotCell, label: string) => (
    <button
      type="button"
      className="pivot-number"
      aria-label={label}
      onClick={() => setDrill({ label, cell: c })}
    >
      {pivotValue(c.value, result?.percent ?? false) || '—'}
    </button>
  );
  return (
    <Modal
      title={t('数据透视')}
      className="studio-dialog sheet-analysis"
      profile="media"
      onClose={close}
      canClose={() => !submitting.current}
    >
      <div className="pivot-settings">
        {dimension('row', '行字段', spec.row)}
        <label>
          {t('汇总方式')}
          <select
            aria-label={t('汇总方式')}
            value={spec.op}
            onChange={(e) =>
              change({
                op: e.target.value as PivotSpec['op'],
                value: spec.value ?? fields[1] ?? fields[0],
              })
            }
          >
            {pivotFunctions.map((op) => (
              <option key={op} value={op}>
                {t(pivotNames[op])}
              </option>
            ))}
          </select>
        </label>
        {spec.op !== 'count' && dimension('value', '数值字段', spec.value ?? '')}
      </div>
      <details className="pivot-options">
        <summary>{t('拆列与筛选')}</summary>
        <div className="pivot-field-list" aria-label={t('字段布局')}>
          {fields.map((f) => (
            <span
              key={f}
              draggable
              onDragStart={(e) => e.dataTransfer.setData('application/x-sheet-field', f)}
            >
              {f}
            </span>
          ))}
        </div>
        <div className="pivot-settings">
          {dimension('column', '列字段', spec.column ?? '', true)}
          {dimension('filter', '筛选字段', spec.filter?.field ?? '', true)}
          {spec.filter && (
            <label>
              {t('取值等于')}
              <select
                aria-label={t('取值等于')}
                value={spec.filter.equals}
                onChange={(e) =>
                  change({ filter: { field: spec.filter!.field, equals: e.target.value } })
                }
              >
                {Array.from(
                  new Set([
                    '',
                    ...display.rows.map((r) => r[headers.indexOf(spec.filter!.field)] ?? ''),
                  ]),
                ).map((v) => (
                  <option key={v} value={v}>
                    {v || t('空白值')}
                  </option>
                ))}
              </select>
            </label>
          )}
          <label>
            {t('时间粒度')}
            <select
              aria-label={t('时间粒度')}
              value={spec.grain}
              onChange={(e) => change({ grain: e.target.value as PivotSpec['grain'] })}
            >
              {(['value', 'day', 'month', 'quarter', 'year'] as const).map((g, i) => (
                <option key={g} value={g}>
                  {t(['原值', '日', '月', '季度', '年'][i]!)}
                </option>
              ))}
            </select>
          </label>
          <label>
            {t('排序依据')}
            <select
              aria-label={t('排序依据')}
              disabled={Boolean(spec.top)}
              value={spec.top ? 'descending' : spec.order}
              onChange={(e) => change({ order: e.target.value as PivotSpec['order'] })}
            >
              {(['source', 'ascending', 'descending'] as const).map((o, i) => (
                <option key={o} value={o}>
                  {t(['来源顺序', '汇总值升序', '汇总值降序'][i]!)}
                </option>
              ))}
            </select>
          </label>
          <label>
            {t('前 N 项，其余合并')}
            <input
              aria-label={t('前 N 项，其余合并')}
              type="number"
              min={1}
              max={100}
              value={spec.top ?? ''}
              onChange={(e) => change({ top: e.target.value ? Number(e.target.value) : undefined })}
            />
          </label>
          <label>
            {t('期间字段')}
            <select
              aria-label={t('期间字段')}
              value={spec.period?.field ?? ''}
              onChange={(e) =>
                change({
                  period: e.target.value ? { field: e.target.value, from: '', to: '' } : undefined,
                })
              }
            >
              <option value="">{t('无')}</option>
              {fields.map((f) => (
                <option key={f}>{f}</option>
              ))}
            </select>
          </label>
          {spec.period &&
            (['from', 'to'] as const).map((k) => (
              <label key={k}>
                {t(k === 'from' ? '开始日期' : '结束日期')}
                <input
                  aria-label={t(k === 'from' ? '开始日期' : '结束日期')}
                  type="date"
                  value={spec.period![k]}
                  onChange={(e) => change({ period: { ...spec.period!, [k]: e.target.value } })}
                />
              </label>
            ))}
        </div>
      </details>
      {analysis.error && <p role="alert">{analysis.error}</p>}
      {result && (
        <>
          <p className="pivot-count" aria-live="polite">
            {t('参与记录')} {result.grand.records.length} / {result.population}
            {!['count', 'distinct'].includes(spec.op) && (
              <>
                {' '}
                · {t('有效数值')} {result.grand.numeric}
              </>
            )}
          </p>
          <div className="pivot-grid" tabIndex={0} role="region" aria-label={t('透视结果')}>
            <table>
              <thead>
                <tr>
                  <th scope="col">{spec.row}</th>
                  {result.columns.map((k, i) => (
                    <th key={k} scope="col">
                      {spec.column ? k : t(pivotNames[spec.op])}
                    </th>
                  ))}
                  {spec.column && <th scope="col">{t('合计')}</th>}
                </tr>
              </thead>
              <tbody>
                {result.rows.map((r) => (
                  <tr key={r.label}>
                    <th scope="row">{r.label}</th>
                    {r.cells.map((c, i) => (
                      <td key={i}>{showCell(c, r.label + ' · ' + result.columns[i])}</td>
                    ))}
                    {spec.column && <td>{showCell(r.total, r.label + ' · ' + t('合计'))}</td>}
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr>
                  <th scope="row">{t('合计')}</th>
                  {result.totals.map((c, i) => (
                    <td key={i}>{showCell(c, t('合计') + ' · ' + result.columns[i])}</td>
                  ))}
                  {spec.column && <td>{showCell(result.grand, t('全部参与记录'))}</td>}
                </tr>
              </tfoot>
            </table>
          </div>
          {drill && (
            <section className="pivot-drill" aria-label={t('参与明细')}>
              <header>
                <strong>
                  {drill.label} · {drill.cell.records.length}
                </strong>
                <button className="text-button" type="button" onClick={() => setDrill(null)}>
                  {t('收起明细')}
                </button>
              </header>
              {drill.cell.records.map((i) => (
                <button
                  type="button"
                  className="text-button"
                  key={i}
                  onClick={() => {
                    close();
                    openRecord(i + 1, Math.max(0, headers.indexOf(spec.value ?? spec.row)), spec);
                  }}
                >
                  {t('第 {v0} 行', { v0: i + 2 })} · {display.rows[i]![headers.indexOf(spec.row)]}
                </button>
              ))}
            </section>
          )}
          {!readOnly && openReport && (
            <details className="pivot-options">
              <summary>{t('生成汇总周报')}</summary>
              <div className="pivot-publish">
                <label>
                  {t('周报名称')}
                  <input
                    aria-label={t('周报名称')}
                    maxLength={120}
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                  />
                </label>
                <button
                  type="button"
                  className="button button-primary"
                  disabled={!destination || !name.trim() || busy}
                  onClick={() => void createReport()}
                >
                  {t('生成周报')}
                </button>
              </div>
              <small>
                {t(
                  destination
                    ? '周报包含分组与统计值。个人明细保存在源表。'
                    : '先保存工作表，再生成周报。',
                )}
              </small>
            </details>
          )}
        </>
      )}
      {openReport && reports.length > 0 && (
        <details className="pivot-options">
          <summary>
            {t('关联周报')} · {reports.length}
          </summary>
          {reports.map((r) => (
            <button
              type="button"
              key={r.id}
              className="text-button"
              onClick={() => openReport(r.id)}
            >
              {r.title} · V{r.sourceVersion}
            </button>
          ))}
        </details>
      )}
      {error && <p role="alert">{t(error)}</p>}
    </Modal>
  );
}
