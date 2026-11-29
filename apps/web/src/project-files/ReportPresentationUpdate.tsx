import { useEffect, useRef, useState } from 'react';
import { readPresentation } from '@ai-xiutu/contracts';
import { projectDocumentsFromResponse } from '../account/document-drafts';
import { t } from '../i18n';
import { api, errorMessage } from '../lib/api';
import type { ProjectDocument } from '../lib/types';
import { planReportPresentationUpdate } from './report-presentation-update';

async function readVersion(id: string, version: number, signal: AbortSignal) {
  const value = await api<{ document: unknown }>('/documents/' + id + '/versions/' + version, {
    signal,
    cache: 'no-store',
  });
  const [doc] = projectDocumentsFromResponse({ documents: [value.document] });
  if (doc?.id !== id || doc.version !== version) throw new Error(t('无法读取引用版本。'));
  return doc;
}

export function ReportPresentationUpdate({
  document,
  source,
  projectId,
  disabled,
  apply,
}: {
  document: ProjectDocument;
  source: ProjectDocument;
  projectId: string;
  disabled: boolean;
  apply: (body: string) => boolean;
}) {
  const [plan, setPlan] = useState<ReturnType<typeof planReportPresentationUpdate> | null>(null);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const request = useRef<AbortController | null>(null);
  useEffect(
    () => () => {
      request.current?.abort();
    },
    [],
  );
  async function prepare() {
    if (request.current || plan || disabled) return;
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    setError('');
    try {
      const current = readPresentation(document.body);
      if (!current?.source) throw new Error(t('无法读取引用版本。'));
      const [oldDoc, firstDoc] = await Promise.all([
        readVersion(source.id, current.source.version, controller.signal),
        readVersion(document.id, 1, controller.signal),
      ]);
      if (controller.signal.aborted) return;
      const original = readPresentation(firstDoc.body);
      if (!original) throw new Error(t('分组或页结构已变，请从新版周报另建演示。'));
      setPlan(planReportPresentationUpdate(current, original, oldDoc, source));
    } catch (cause) {
      if (!controller.signal.aborted) setError(errorMessage(cause));
    } finally {
      if (!controller.signal.aborted) {
        request.current = null;
        setBusy(false);
      }
    }
  }
  async function accept() {
    if (!plan || disabled || request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    setError('');
    try {
      const docs = projectDocumentsFromResponse(
        await api<unknown>('/projects/' + projectId + '/documents', {
          signal: controller.signal,
          cache: 'no-store',
        }),
      );
      if (controller.signal.aborted) return;
      if (
        !docs.some((d) => d.id === document.id && d.version === document.version) ||
        !docs.some((d) => d.id === source.id && d.version === source.version)
      )
        throw new Error(t('文件版本已变化，请刷新后重新核对。'));
      if (!apply(plan.body)) throw new Error(t('文件版本已变化，请刷新后重新核对。'));
    } catch (cause) {
      if (!controller.signal.aborted) setError(errorMessage(cause));
    } finally {
      if (!controller.signal.aborted) {
        request.current = null;
        setBusy(false);
      }
    }
  }
  return (
    <details
      className="report-origin"
      onToggle={(event) => {
        if (event.currentTarget.open) void prepare();
      }}
    >
      <summary>
        {t('更新演示数据')} · V{source.version}
      </summary>
      {busy && <span role="status">{t('读取中')}</span>}
      {error && <p role="alert">{t(error)}</p>}
      {plan && (
        <>
          {plan.examples.length > 0 && (
            <ul>
              {plan.examples.map((change) => (
                <li key={JSON.stringify(change)}>
                  {change.before} → {change.after}
                </li>
              ))}
            </ul>
          )}
          <button
            type="button"
            className="text-button"
            disabled={disabled || busy}
            onClick={() => void accept()}
          >
            {t('采用周报数据')}
          </button>
        </>
      )}
    </details>
  );
}
