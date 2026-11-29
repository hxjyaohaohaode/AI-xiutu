import { useEffect, useRef, useState } from 'react';
import { api, errorMessage, jsonRequest } from '../lib/api';
import { t } from '../i18n';
import type { ProjectDocument } from '../lib/types';
type Link = {
  id: string;
  sourceId: string;
  sourceTitle: string;
  sourceVersion: number;
  currentSourceVersion: number;
};
export function SheetReportOrigin({
  doc,
  canRefresh,
  open,
  saved,
}: {
  doc: ProjectDocument;
  canRefresh: boolean;
  open: (id: string) => void;
  saved: (doc: ProjectDocument) => void;
}) {
  const [link, setLink] = useState<Link | null>(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const serial = useRef(0),
    submitting = useRef(false);
  async function load(n: number) {
    const result = await api<{ reports: Link[] }>('/documents/' + doc.id + '/summary-reports');
    if (n === serial.current) setLink(result.reports.find((r) => r.id === doc.id) ?? null);
  }
  useEffect(() => {
    const n = ++serial.current;
    setLink(null);
    setError('');
    setBusy(false);
    void load(n).catch((e) => {
      if (n === serial.current) setError(errorMessage(e));
    });
    return () => {
      serial.current++;
    };
  }, [doc.id, doc.version]);
  async function refresh() {
    if (!link || !canRefresh || submitting.current) return;
    const n = serial.current;
    submitting.current = true;
    setBusy(true);
    setError('');
    try {
      const result = await api<{ document: ProjectDocument }>(
        '/documents/' + doc.id + '/refresh-summary',
        jsonRequest('POST', {
          expectedVersion: doc.version,
          sourceVersion: link.currentSourceVersion,
        }),
      );
      if (n === serial.current) saved(result.document);
    } catch (e) {
      if (n === serial.current) {
        setError(errorMessage(e));
        await load(n).catch(() => {});
      }
    } finally {
      submitting.current = false;
      if (n === serial.current) setBusy(false);
    }
  }
  if (!link)
    return error && doc.body.includes('源表版本 V') ? <p role="alert">{t(error)}</p> : null;
  return (
    <details
      className="report-origin"
      onToggle={(e) => {
        if (e.currentTarget.open)
          void load(serial.current).catch((err) => setError(errorMessage(err)));
      }}
    >
      <summary>
        {t('汇总来源')} · V{link.sourceVersion}
      </summary>
      <button type="button" className="text-button" onClick={() => open(link.sourceId)}>
        {link.sourceTitle}
      </button>
      {link.currentSourceVersion > link.sourceVersion && canRefresh && (
        <button
          type="button"
          className="text-button"
          disabled={busy}
          onClick={() => void refresh()}
        >
          {t('从源表刷新')} · V{link.currentSourceVersion}
        </button>
      )}
      {error && <p role="alert">{t(error)}</p>}
    </details>
  );
}
