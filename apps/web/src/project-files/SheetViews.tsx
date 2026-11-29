import { useMemo, useState } from 'react';
import {
  addProjectRecord,
  calculatedCellText,
  columnName,
  editProjectCell,
  numericCell,
  type CalculatedCell,
  type ProjectSheet,
  type SheetView,
} from '@ai-xiutu/contracts/office-data';
import { t } from '../i18n';
import { ChoiceSelect } from '../components/ChoiceSelect';
import { SheetCalendar } from './SheetCalendar';
import { SheetGantt } from './SheetGantt';
import { SheetFormDesigner, SheetResponseFields, type FormDestination } from './SheetForm';

export function SheetViews({
  sheet,
  settings,
  readOnly,
  results,
  onSettings,
  onWrite,
  onOpenRecord,
  onAnalysis,
  destination,
  personal,
}: {
  destination?: FormDestination;
  onAnalysis:()=>void;
  personal:boolean;
  sheet: ProjectSheet;
  settings: SheetView;
  readOnly: boolean;
  results: ReadonlyMap<string, CalculatedCell>;
  onSettings: (view: SheetView) => boolean;
  onWrite: (body: string | null) => boolean;
  onOpenRecord: (row:number,col:number) => void;
}) {
  const [design,setDesign] = useState(false);
  const { table } = sheet,
    [limit, setLimit] = useState(80),
    [form, setForm] = useState<Record<number, string>>({}),
    [notice, setNotice] = useState('');
  const [newGroup, setNewGroup] = useState(''),
    [drag, setDrag] = useState<number | null>(null);
  const currentGroup = Math.min(settings.group, table.headers.length - 1),
    sort = Math.min(settings.sort, table.headers.length - 1);
  const rows = useMemo(() => {
    const text = settings.query.trim().toLocaleLowerCase();
    const items = table.rows
      .map((values, i) => ({
        id: i + 1,
        values: values.map((v, c) => {
          const result = results.get(columnName(c) + (i + 2));
          return result ? calculatedCellText(result.value) : v;
        }),
      }))
      .filter(
        (row) =>
          row.values.some((v) => v !== '') &&
          (!text || row.values.some((v) => v.toLocaleLowerCase().includes(text))),
      );
    const mult = settings.order === 'desc' ? -1 : 1;
    if (settings.order !== 'source')
      items.sort((a, b) => {
        const left = a.values[sort] ?? '',
          right = b.values[sort] ?? '',
          x = numericCell(left),
          y = numericCell(right);
        return (
          mult *
          (x && y ? x.value - y.value : left.localeCompare(right, undefined, { numeric: true }))
        );
      });
    return items;
  }, [table, results, settings.query, settings.order, sort]);
  const groups = [
    ...new Set([...rows.map((r) => r.values[currentGroup] ?? ''), ...(newGroup ? [newGroup] : [])]),
  ];
  function move(row: number, value: string) {
    if (readOnly || row < 1 || table.formulas?.[columnName(currentGroup) + (row + 1)]) return;
    if (onWrite(editProjectCell(sheet, row, currentGroup, "'" + value)))
      setNotice(t('分组已更新。'));
  }
  function groupSelect(row: number, current: string) {
    return (
      <select
        aria-label={t('移动记录到分组')}
        value={current}
        disabled={readOnly || !!table.formulas?.[columnName(currentGroup) + (row + 1)]}
        onChange={(e) => move(row, e.target.value)}
      >
        {groups.map((g) => (
          <option key={g} value={g}>
            {g || t('未分组')}
          </option>
        ))}
      </select>
    );
  }
  return (
    <div className="sheet-views">
      <ChoiceSelect<SheetView['mode'] | 'analysis'>
        ariaLabel={t('数据视图')}
        value={settings.mode}
        onValueChange={(mode) => {
          setNotice('');
          setLimit(80);
          if(mode==='analysis')onAnalysis();else onSettings({ ...settings, mode });
        }}
        size="compact"
        options={[
          { value: 'grid', label: t('网格') },
          { value: 'records', label: t('记录列表') },
          { value: 'board', label: t('分组看板') },
          { value: 'calendar', label: t('日历视图') },
          { value: 'gantt', label: t('甘特视图') },
          { value: 'analysis', label: t('数据透视') },
          ...(!personal ? [{ value: 'form' as const, label: t('录入表单') }] : []),
        ]}
      />
      {settings.mode === 'gantt' && <SheetGantt headers={table.headers} rows={rows} settings={settings} onSettings={onSettings} onOpen={onOpenRecord}/>}
      {settings.mode === 'calendar' && <SheetCalendar key={settings.startColumn??'auto'} headers={table.headers} rows={rows} settings={settings} onSettings={onSettings} onOpen={onOpenRecord}/>}
      {(settings.mode === 'board' || settings.mode === 'records') && (
        <>
          <div className="inline-actions">
            <label>
              {t('筛选记录')}
              <input
                type="search"
                maxLength={140}
                value={settings.query}
                onChange={(e) => onSettings({ ...settings, query: e.target.value })}
              />
            </label>
            <label>
              {t('排序字段')}
              <select
                aria-label={t('排序字段')}
                value={sort}
                onChange={(e) => onSettings({ ...settings, sort: Number(e.target.value) })}
              >
                {table.headers.map((h, i) => (
                  <option key={i} value={i}>
                    {h}
                  </option>
                ))}
              </select>
            </label>
            <select
              aria-label={t('记录顺序')}
              value={settings.order}
              onChange={(e) =>
                onSettings({ ...settings, order: e.target.value as SheetView['order'] })
              }
            >
              <option value="source">{t('原始顺序')}</option>
              <option value="asc">{t('升序')}</option>
              <option value="desc">{t('降序')}</option>
            </select>
            {settings.mode === 'board' && (
              <>
                <label>
                  {t('分组字段')}
                  <select
                    aria-label={t('分组字段')}
                    value={currentGroup}
                    onChange={(e) => onSettings({ ...settings, group: Number(e.target.value) })}
                  >
                    {table.headers.map((h, i) => (
                      <option key={i} value={i}>
                        {h}
                      </option>
                    ))}
                  </select>
                </label>
                {!readOnly && (
                  <label>
                    {t('新分组值')}
                    <input
                      maxLength={120}
                      value={newGroup}
                      onChange={(e) => setNewGroup(e.target.value)}
                    />
                  </label>
                )}
              </>
            )}
          </div>
          {settings.mode === 'records' ? (
            <div className="project-sheet-scroll">
              <table>
                <thead>
                  <tr>
                    {table.headers.map((h, i) => (
                      <th key={i}>{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {rows.slice(0, limit).map((r) => (
                    <tr key={r.id}>
                      {r.values.map((v, i) => (
                        <td key={i}>{v}</td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="sheet-board">
              {groups
                .filter(
                  (g) =>
                    rows.slice(0, limit).some((r) => r.values[currentGroup] === g) ||
                    g === newGroup,
                )
                .map((g) => (
                  <section
                    key={g}
                    onDragOver={(e) => {
                      if (drag !== null && !readOnly) e.preventDefault();
                    }}
                    onDrop={(e) => {
                      if (drag !== null && !readOnly) {
                        e.preventDefault();
                        move(drag, g);
                        setDrag(null);
                      }
                    }}
                  >
                    <h3>{g || t('未分组')}</h3>
                    {rows
                      .slice(0, limit)
                      .filter((r) => r.values[currentGroup] === g)
                      .map((r) => (
                        <article
                          key={r.id}
                          draggable={
                            !readOnly && !table.formulas?.[columnName(currentGroup) + (r.id + 1)]
                          }
                          onDragStart={() => setDrag(r.id)}
                          onDragEnd={() => setDrag(null)}
                        >
                          <strong>
                            {r.values.find((v, i) => i !== currentGroup && v) || String(r.id + 1)}
                          </strong>
                          <dl>
                            {table.headers.map((h, i) =>
                              i !== currentGroup && r.values[i] ? (
                                <div key={i}>
                                  <dt>{h}</dt>
                                  <dd>{r.values[i]}</dd>
                                </div>
                              ) : null,
                            )}
                          </dl>
                          {groupSelect(r.id, g)}
                        </article>
                      ))}
                  </section>
                ))}
            </div>
          )}
          <output>{t('{v0} 条记录', { v0: rows.length })}</output>
          {rows.length > limit && (
            <button type="button" className="text-button" onClick={() => setLimit(limit + 80)}>
              {t('加载更多')}
            </button>
          )}
        </>
      )}
      {settings.mode === 'form' && !readOnly && <button type="button" className="text-button form-designer-trigger" onClick={() => setDesign(true)}>{t('设计录入表单')}</button>}
      {design && !readOnly && <SheetFormDesigner headers={table.headers} initial={settings.form} close={() => setDesign(false)} save={form => onSettings({ ...settings,form })}/>}
      {settings.mode === 'form' && settings.form && <SheetResponseFields key={settings.form.id} form={settings.form} headers={table.headers}
        editable={!readOnly} destination={destination} local={values => !readOnly && onWrite(addProjectRecord(sheet,values))}/>}
      {settings.mode === 'form' && !settings.form && (
        <div className="sheet-entry">
          <div className="sheet-fields">
            {table.headers.map((h, i) => (
              <label className="field" key={i}>
                {h}
                <input
                  aria-label={h}
                  disabled={readOnly}
                  maxLength={32767}
                  value={form[i] ?? ''}
                  onChange={(e) => setForm((old) => ({ ...old, [i]: e.target.value }))}
                />
              </label>
            ))}
          </div>
          <button
            type="button"
            className="button button-secondary"
            disabled={readOnly || !Object.values(form).some((v) => v.trim())}
            onClick={() => {
              if (
                onWrite(
                  addProjectRecord(
                    sheet,
                    table.headers.map((_, i) => form[i] ?? ''),
                  ),
                )
              ) {
                setForm({});
                setNotice(t('记录已写入工作表。'));
              }
            }}
          >
            {t('添加记录')}
          </button>
        </div>
      )}
      {notice && <output aria-live="polite">{notice}</output>}
    </div>
  );
}
