import { useEffect, useMemo, useRef, useState } from 'react';
import { Modal } from '../components/Ui';
import { t } from '../i18n';
import type { DocumentFormat, ParagraphFormat } from '@ai-xiutu/contracts';
import type { ProjectDocument } from '../lib/types';
import { matchSampleFormat, selectedSampleFormat } from './sample-format';
import { downloadBlob, errorMessage } from '../lib/api';
import './sample-format.css';
export function SampleFormatDialog({
  body,
  format,
  sources,
  onApply,
  onClose,
}: {
  body: string;
  format: DocumentFormat | null | undefined;
  sources: ProjectDocument[];
  onApply: (format: DocumentFormat) => boolean;
  onClose: () => void;
}) {
  const sourcesWithFormat = sources.filter(
    (s) => s.formatting?.layout || s.formatting?.paragraphs.length,
  );
  const [id, setId] = useState(''),
    [local, setLocal] = useState<{
      title: string;
      body: string;
      formatting?: DocumentFormat | null;
    } | null>(null);
  const [groups, setGroups] = useState({ text: true, paragraph: true }),
    [useLayout, setUseLayout] = useState(true);
  const [excluded, setExcluded] = useState<Set<number>>(() => new Set()),
    [page, setPage] = useState(0);
  const [error, setError] = useState(''),
    [reading, setReading] = useState(false);
  const serial = useRef(0);
  useEffect(
    () => () => {
      serial.current++;
    },
    [],
  );
  const source = local ?? sourcesWithFormat.find((s) => s.id === id);
  const proposal = useMemo(
    () =>
      source?.formatting
        ? matchSampleFormat(body, format, source.body, source.formatting, groups)
        : null,
    [body, format, source, groups],
  );
  const changes = proposal?.changes ?? [],
    selected = changes.filter((c) => !excluded.has(c.line)).length;
  const size = 16,
    start = Math.min(page, Math.max(0, Math.ceil(changes.length / size) - 1)) * size;
  function reset() {
    setError('');
    setExcluded(new Set());
    setUseLayout(true);
    setPage(0);
  }
  async function readLocal(file?: File) {
    if (!file) return;
    const n = ++serial.current;
    setReading(true);
    setLocal(null);
    setId('');
    reset();
    try {
      if (file.size > 48 * 1024 * 1024) throw Error(t('样稿超过 48 MB。'));
      const { docxFromBlob } = await import('../file-center/convert');
      const doc = await docxFromBlob(file.name, file);
      if (n === serial.current) {
        if (!doc.formatting) throw Error(t('样稿没有可识别的文字或段落样式。'));
        setLocal(doc);
      }
    } catch (e) {
      if (n === serial.current) setError(errorMessage(e));
    } finally {
      if (n === serial.current) setReading(false);
    }
  }
  async function saveOriginal(file?: File) {
    if (!file || !proposal || !selected) return;
    const request = ++serial.current;
    setError('');
    setReading(true);
    try {
      const { formattedWordOriginal } = await import('./native-word-format');
      const copy = await formattedWordOriginal(
        file,
        body,
        proposal.changes.filter((c) => !excluded.has(c.line)),
      );
      if (request === serial.current)
        downloadBlob(copy, file.name.replace(/\.docx$/i, '') + ' · ' + t('选段排版') + '.docx');
    } catch (e) {
      if (request === serial.current) setError(errorMessage(e));
    } finally {
      if (request === serial.current) setReading(false);
    }
  }
  const summary = (p: ParagraphFormat) => {
    const first = p.runs[0],
      parts = [];
    if (first?.font) parts.push(first.font);
    if (first?.size) parts.push(first.size + ' pt');
    if (p.firstLine !== undefined) parts.push(t('首行') + ' ' + p.firstLine + ' pt');
    if (p.after !== undefined) parts.push(t('段后') + ' ' + p.after + ' pt');
    if (p.spacing) parts.push(t('行距') + ' ' + p.spacing);
    if (p.indent) parts.push(t('缩进') + ' ' + 36 * p.indent + ' pt');
    if (p.align)
      parts.push(
        t(
          ({ left: '左对齐', right: '右对齐', center: '居中', justify: '两端对齐' } as const)[
            p.align
          ],
        ),
      );
    if (first?.color) parts.push(first.color);
    return parts.join(' · ') || t('文档默认');
  };
  return (
    <Modal
      title={t('套用样稿排版')}
      profile="detail"
      onClose={onClose}
      className="studio-dialog sample-review"
    >
      <div className="sample-tools">
        <label>
          {t('样稿文档')}
          <select
            aria-label={t('样稿文档')}
            value={id}
            onChange={(e) => {
              serial.current++;
              setReading(false);
              setLocal(null);
              setId(e.target.value);
              reset();
            }}
          >
            <option value="">{local ? local.title : t('选择项目文档')}</option>
            {sourcesWithFormat.map((s) => (
              <option key={s.id} value={s.id}>
                {s.title} · V{s.version}
              </option>
            ))}
          </select>
        </label>
        <label className="sample-local text-button">
          {t('本机 Word 样稿')}
          <input
            aria-label={t('本机 Word 样稿')}
            type="file"
            accept=".docx"
            onChange={(e) => {
              void readLocal(e.target.files?.[0]);
              e.target.value = '';
            }}
          />
        </label>
      </div>
      {reading && <p role="status">{t('读取中')}</p>}
      {error && <p role="alert">{t(error)}</p>}
      {source && (
        <>
          <div className="sample-options">
            {(['text', 'paragraph'] as const).map((k) => (
              <label key={k}>
                <input
                  type="checkbox"
                  checked={groups[k]}
                  onChange={(e) => setGroups((v) => ({ ...v, [k]: e.target.checked }))}
                />
                {t(k === 'text' ? '字体与颜色' : '段落设置')}
              </label>
            ))}
            {proposal?.layout && (
              <label>
                <input
                  type="checkbox"
                  checked={useLayout}
                  onChange={(e) => setUseLayout(e.target.checked)}
                />
                {t('全文默认样式')}
              </label>
            )}
          </div>
          {changes.length > 0 && (
            <>
              <header className="sample-select">
                <span aria-live="polite">
                  {t('已选段落')} {selected} / {changes.length}
                </span>
                <button
                  className="text-button"
                  type="button"
                  onClick={() =>
                    setExcluded(
                      selected === changes.length ? new Set(changes.map((c) => c.line)) : new Set(),
                    )
                  }
                >
                  {t(selected === changes.length ? '全不选' : '全选')}
                </button>
              </header>
              <ul className="sample-lines">
                {changes.slice(start, start + size).map((c) => (
                  <li key={c.line}>
                    <input
                      type="checkbox"
                      aria-label={t('应用第 {v0} 段', { v0: c.line + 1 })}
                      checked={!excluded.has(c.line)}
                      onChange={(e) => {
                        const next = new Set(excluded);
                        if (e.target.checked) next.delete(c.line);
                        else next.add(c.line);
                        setExcluded(next);
                      }}
                    />
                    <details>
                      <summary>{c.text}</summary>
                      <div>
                        {t('原格式')} · {summary(c.before)}
                      </div>
                      <div>
                        {t('样稿格式')} · {summary(c.after)}
                      </div>
                    </details>
                  </li>
                ))}
              </ul>
              {changes.length > size && (
                <div className="sample-select">
                  <button
                    type="button"
                    className="text-button"
                    disabled={!start}
                    onClick={() => setPage(start / size - 1)}
                  >
                    {t('上一页')}
                  </button>
                  <span>
                    {start + 1}–{Math.min(start + size, changes.length)}
                  </span>
                  <button
                    type="button"
                    className="text-button"
                    disabled={start + size >= changes.length}
                    onClick={() => setPage(start / size + 1)}
                  >
                    {t('下一页')}
                  </button>
                </div>
              )}
            </>
          )}
          {!changes.length && !proposal?.layout && (
            <p role="status">{t('没有可应用的格式差异。')}</p>
          )}
          <footer className="sample-actions">
            {selected > 0 && (
              <label className="sample-local text-button">
                {t('选段另存 Word 原稿副本')}
                <input
                  type="file"
                  accept=".docx"
                  aria-label={t('选段另存 Word 原稿副本')}
                  disabled={reading}
                  onChange={(e) => {
                    void saveOriginal(e.target.files?.[0]);
                    e.target.value = '';
                  }}
                />
              </label>
            )}
            <button
              type="button"
              className="button button-primary"
              disabled={reading || !proposal || (!selected && !(useLayout && proposal.layout))}
              onClick={() => {
                if (
                  proposal &&
                  onApply(
                    selectedSampleFormat(format, proposal, excluded, useLayout && proposal.layout),
                  )
                )
                  onClose();
              }}
            >
              {t('应用到当前文档')}
            </button>
          </footer>
        </>
      )}
    </Modal>
  );
}
