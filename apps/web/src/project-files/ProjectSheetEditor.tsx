import { officeCharts, type DocumentLayout } from '@ai-xiutu/contracts';
import { useEffect, useMemo, useRef, useState } from 'react';
import { ChartBar, CaretLeft, CaretRight } from '@phosphor-icons/react';
import { chartNames, chartSvg } from '@ai-xiutu/contracts/office-data';
import { columnName, editProjectCell, expandProjectSheet, pasteProjectCells, fillProjectCells, defaultSheetView, setProjectSheetView, type SheetView, type ProjectSheet } from '@ai-xiutu/contracts/office-data';
import { calculateSheet, calculatedCellText, calculatedTable } from '@ai-xiutu/contracts/office-data';
import { t } from '../i18n';
import './project-sheet.css';
import { SheetViews } from './SheetViews';
import { SheetAnalysis } from './SheetAnalysis';
import { PersonalViewControls, personalViewOf } from './PersonalSheetView';
import type { PersonalSheetView, PivotSpec } from '@ai-xiutu/contracts/office-data';
import type { FormDestination } from './SheetForm';

export function ProjectSheetEditor({
  sheet,
  title,
  readOnly,
  onChange,
  onSource, chart, onChart, destination, onGridReady, onOpenReport,
}: {
  destination?: FormDestination;
  onOpenReport?: (id:string)=>void;
  onGridReady?: (input: HTMLTextAreaElement) => void;
  sheet: ProjectSheet;
  title: string;
  readOnly: boolean;
  onChange: (body: string) => boolean;
  onSource: () => void; chart: DocumentLayout['chart']; onChart: (chart: DocumentLayout['chart']) => boolean;
}) {
  const [analysis,setAnalysis]=useState(false);
  const [drill,setDrill]=useState<PivotSpec|null>(null);
  useEffect(()=>{setDrill(null);setAnalysis(false);},[destination?.documentId,destination?.actorId]);
  const firstCell=useRef<HTMLTextAreaElement>(null);
  useEffect(() => { if (firstCell.current && !readOnly) onGridReady?.(firstCell.current); },[onGridReady,readOnly]);
  const [page, setPage] = useState(0),
    [column, setColumn] = useState(0);
  const [showChart, setShowChart] = useState(false),
    [error, setError] = useState('');
  const [headerDraft, setHeaderDraft] = useState<{ col: number; value: string } | null>(null);
  const [selection, setSelection] = useState({ row: 1, col: 0 });
  const [fillCount, setFillCount] = useState(1);
  const [editing, setEditing] = useState<string | null>(null);
  const [personal,setPersonal] = useState<PersonalSheetView|null>(null);
  const [readerView,setReaderView] = useState<SheetView|null>(null);
  const { table } = sheet;
  const savedSettings: SheetView = personal ?? (readOnly ? readerView : null) ?? sheet.view ?? defaultSheetView;
  const settings = useMemo(() => ({ ...savedSettings,...(drill?{mode:'grid' as const}:{}),
    group: Math.min(savedSettings.group,table.headers.length-1), sort: Math.min(savedSettings.sort,table.headers.length-1)
  }),[savedSettings,table.headers.length,drill]);
  const results = useMemo(() => calculateSheet(table), [table]);
  const selectedAddress = columnName(selection.col) + (selection.row + 1);
  const activeCalculation = results.get(selectedAddress);
  const rowsPerPage = 12,
    colsPerPage = 6;
  const rows = table.rows.slice(page * rowsPerPage, (page + 1) * rowsPerPage);
  const cols = table.headers
    .slice(column * colsPerPage, (column + 1) * colsPerPage)
    .map((_, i) => column * colsPerPage + i);
  const preview = useMemo(() => {
    if (!showChart) return null;
    try {
      return {
        src: 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(chartSvg(title, [calculatedTable(table, results)], chart)),
      };
    } catch (cause) {
      return { error: cause instanceof Error ? cause.message : '' };
    }
  }, [table, results, showChart, title, chart]);
  function write(row: number, col: number, value: string) {
    if (readOnly) return;
    if (!row && !value.trim()) {
      setHeaderDraft({ col, value });
      return;
    }
    const next = editProjectCell(sheet, row, col, value);
    if (!next || !onChange(next)) {
      setError(t('表格内容超过保存范围。'));
      return;
    }
    setHeaderDraft(null);
    setError('');
  }
  const raw = (row: number, col: number) =>
    table.formulas?.[columnName(col) + (row + 1)] ??
      (row ? table.rows[row - 1]?.[col] : table.headers[col]) ?? '';
  function expand(dimension: 'row' | 'column') {
    const added = expandProjectSheet(sheet, dimension, t('数据') + ' ' + columnName(table.headers.length));
    if (!added || !onChange(added)) setError(t('表格内容超过保存范围。'));
    else setError('');
  }
  function applyGrid(next: string | null) {
    if (!readOnly && next && onChange(next)) { setError(''); return true; }
    setError(t('范围无效或超过工作表容量，未写入单元格。')); return false;
  }
  const cell = (row: number, col: number, value: string) => {
    const address = columnName(col) + (row + 1);
    const calculation = results.get(address);
    const shown = calculation && editing !== address ? calculatedCellText(calculation.value) : raw(row, col);
    return <textarea
      rows={1}
      aria-label={address}
      aria-invalid={!!calculation?.value && typeof calculation.value === 'object'}
      title={calculation ? calculatedCellText(calculation.value) : undefined}
      ref={row === 1 && col === 0 ? firstCell : undefined}
      data-selected={address === selectedAddress}
      readOnly={readOnly}
      value={!row && headerDraft?.col === col ? headerDraft.value : calculation ? shown : value}
      onChange={(e) => write(row, col, e.target.value)}
      onPaste={event => {
        if (readOnly) return;
        const value = event.clipboardData.getData('text/plain');
        if (/[\t\r\n]/.test(value)) {
          event.preventDefault();
          applyGrid(pasteProjectCells(sheet, row, col, value));
        }
      }}
      onFocus={() => { setSelection({ row, col }); setEditing(address); }}
      onBlur={() => {
        setEditing(null);
        if (!row && headerDraft?.col === col) {
          setHeaderDraft(null);
          setError(t('表头不能为空。'));
        }
      }}
    />;
  };
  function openRecord(row:number,col:number) {
    const view={...settings,mode:'grid' as const};
    if(settings.mode!=='grid'){
      if(personal)setPersonal(personalViewOf(view));else if(readOnly)setReaderView(view);else if(!applyGrid(setProjectSheetView(sheet,view)))return;
    }
    setPage(Math.floor((row-1)/rowsPerPage));setColumn(Math.floor(col/colsPerPage));setSelection({row,col});
  }
  return (
    <section className="project-sheet" aria-label={t('工作表')}>
      <div className="project-sheet-bar">
        {sheet.filename && sheet.range && <span>{sheet.filename} · {sheet.range}</span>}
        <button type="button" className="text-button" onClick={onSource}>
          {t('正文')}
        </button>
        {showChart && !readOnly && <select aria-label={t('图表类型')} value={chart}
          onChange={e => onChart(officeCharts[e.target.selectedIndex]!)}>
          {officeCharts.map(kind => <option key={kind} value={kind}>{t(chartNames[kind])}</option>)}
        </select>}
        <button
          type="button"
          className="text-button"
          aria-pressed={showChart}
          onClick={() => setShowChart(!showChart)}
        >
          <ChartBar size={17} />
          {t('图表预览')}
        </button>
        {!readOnly && <>
          <button type="button" className="text-button" onClick={() => expand('row')}>{t('添加行')}</button>
          <button type="button" className="text-button" onClick={() => expand('column')}>{t('添加列')}</button>
        </>}
      </div>
      {destination && <PersonalViewControls docId={destination.documentId} columns={table.headers.length} settings={settings}
        personal={personal} change={setPersonal}/>}
      {drill&&!analysis&&<button type="button" className="text-button" onClick={()=>setAnalysis(true)}>{t('返回数据透视')}</button>}
      {analysis && <SheetAnalysis table={table} title={title} destination={destination} readOnly={readOnly} initialSpec={drill??undefined} openRecord={(row,col,spec)=>{setDrill(spec);setPage(Math.floor((row-1)/rowsPerPage));setColumn(Math.floor(col/colsPerPage));setSelection({row,col});}} openReport={onOpenReport} close={()=>{setAnalysis(false);setDrill(null);}}/>}
      <SheetViews onAnalysis={()=>setAnalysis(true)} sheet={sheet} personal={!!personal} destination={destination} settings={settings} readOnly={readOnly} results={results} onWrite={applyGrid}
        onSettings={v=>{setDrill(null);if(personal){setPersonal(personalViewOf(v));return true;}if(readOnly){setReaderView(v);return true;} return applyGrid(setProjectSheetView(sheet,v));}}
        onOpenRecord={openRecord}/>
      {settings.mode==='grid' && <><div className="project-sheet-formula">
        <label htmlFor="project-sheet-expression">{selectedAddress}</label>
        <span aria-hidden="true">ƒx</span>
        <input id="project-sheet-expression" aria-label={t('公式栏')} readOnly={readOnly}
          value={raw(selection.row, selection.col)} placeholder={t('公式以 = 开头')}
          onChange={e => write(selection.row, selection.col, e.target.value)} />
        {!readOnly && selection.row > 0 && <details className="sheet-fill"><summary>{t('填充')}</summary><div className="inline-actions">
          <label>{t('单元格数')}<input type="number" min={1} max={999} value={fillCount} onChange={event => setFillCount(Number(event.target.value))}/></label>
          <button type="button" className="text-button" onClick={() => applyGrid(fillProjectCells(sheet, selection.row, selection.col,'down',fillCount))}>{t('向下填充')}</button>
          <button type="button" className="text-button" onClick={() => applyGrid(fillProjectCells(sheet, selection.row, selection.col,'right',fillCount))}>{t('向右填充')}</button>
        </div></details>}
        {activeCalculation && <output aria-live="polite">{calculatedCellText(activeCalculation.value)}</output>}
      </div>
      <div className="project-sheet-scroll">
        <table>
          <thead>
            <tr>
              {cols.map((c) => (
                <th key={c} scope="col">
                  {cell(0, c, table.headers[c]!)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={page * rowsPerPage + i}>
                {cols.map((c) => (
                  <td key={c}>{cell(1 + page * rowsPerPage + i, c, r[c]!)}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {(table.rows.length > rowsPerPage || table.headers.length > colsPerPage) && (
        <div className="project-sheet-pages">
          {table.rows.length > rowsPerPage && (
            <>
              <button
                type="button"
                aria-label={t('上一页')}
                disabled={!page}
                onClick={() => setPage(page - 1)}
              >
                <CaretLeft />
              </button>
              <span>
                {page * rowsPerPage + 1}–{Math.min((page + 1) * rowsPerPage, table.rows.length)} /{' '}
                {table.rows.length}
              </span>
              <button
                type="button"
                aria-label={t('下一页')}
                disabled={(page + 1) * rowsPerPage >= table.rows.length}
                onClick={() => setPage(page + 1)}
              >
                <CaretRight />
              </button>
            </>
          )}
          {table.headers.length > colsPerPage && (
            <>
              <button
                type="button"
                aria-label={t('上一组列')}
                disabled={!column}
                onClick={() => setColumn(column - 1)}
              >
                <CaretLeft />
              </button>
              <span>
                {columnName(cols[0]!)}–{columnName(cols[cols.length - 1]!)}
              </span>
              <button
                type="button"
                aria-label={t('下一组列')}
                disabled={(column + 1) * colsPerPage >= table.headers.length}
                onClick={() => setColumn(column + 1)}
              >
                <CaretRight />
              </button>
            </>
          )}
        </div>
      )}
      </>}
      {error && <p role="alert">{error}</p>}
      {preview?.src && <img src={preview.src} alt={t('当前工作表图表')} />}
      {preview?.error && <p role="status">{t(preview.error)}</p>}
    </section>
  );
}
