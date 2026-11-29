import { useEffect, useRef, useState } from 'react';
import { FolderOpen, LinkSimple, X } from '@phosphor-icons/react';
import { Modal, InlineError } from '../components/Ui';
import { api, errorMessage, jsonRequest } from '../lib/api';
import type { Project, ProjectDocument } from '../lib/types';
import { t } from '../i18n';

type CollectionEntry = {
  id: string;
  projectId: string;
  projectTitle: string;
  title: string;
  version: number;
};
type Page = { documents: CollectionEntry[]; next: string | null };

export function DocumentCollections({
  project,
  selected,
  canEdit,
  onOpen,
}: {
  project: Project;
  selected: ProjectDocument | null;
  canEdit: boolean;
  onOpen: (projectId: string, documentId: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [projects, setProjects] = useState<Project[]>([]);
  const [target, setTarget] = useState('');
  const [rows, setRows] = useState<CollectionEntry[]>([]);
  const [next, setNext] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const active = useRef<AbortController | null>(null);
  const root = '/projects/' + project.id + '/document-collections';
  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    active.current = controller;
    setBusy(true);
    setMessage('');
    setError('');
    setRows([]);
    setProjects([]);
    setTarget('');
    setNext(null);
    const options = { signal: controller.signal };
    void Promise.all([api<Page>(root, options), api<{ projects: Project[] }>('/projects', options)])
      .then(([page, list]) => {
        if (controller.signal.aborted) return;
        setRows(page.documents);
        setNext(page.next);
        setProjects(
          list.projects.filter(
            (p) => p.id !== project.id && ['owner', 'admin', 'editor'].includes(p.role),
          ),
        );
      })
      .catch((cause) => {
        if (!controller.signal.aborted) setError(errorMessage(cause));
      })
      .finally(() => {
        if (!controller.signal.aborted) setBusy(false);
      });
    return () => {
      controller.abort();
      active.current = null;
    };
  }, [open, project.id, root]);

  async function run(action: (signal: AbortSignal) => Promise<void>) {
    const controller = active.current;
    if (!controller || busy) return;
    setBusy(true);
    setError('');
    setMessage('');
    try {
      await action(controller.signal);
    } catch (cause) {
      if (!controller.signal.aborted) setError(errorMessage(cause));
    } finally {
      if (!controller.signal.aborted) setBusy(false);
    }
  }
  return (
    <>
      <button type="button" className="text-button" onClick={() => setOpen(true)}>
        <FolderOpen size={16} />
        {t('项目收录')}
      </button>
      {open && (
        <Modal
          title={t('项目收录')}
          subtitle={project.title}
          className="studio-dialog"
          onClose={() => setOpen(false)}
        >
          {selected && (
            <div className="form-stack">
              <label className="field">
                {t('将当前文件收录到项目')}
                <select value={target} onChange={(e) => setTarget(e.target.value)} disabled={busy}>
                  <option value="">{t('选择目标项目')}</option>
                  {projects.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.title}
                    </option>
                  ))}
                </select>
              </label>
              <button
                type="button"
                className="button button-secondary"
                disabled={busy || !target}
                onClick={() =>
                  void run(async (signal) => {
                    await api('/projects/' + target + '/document-collections/' + selected.id, {
                      ...jsonRequest('PUT', {}),
                      signal,
                    });
                    if (!signal.aborted) setMessage(t('已收录，原文件权限保留。'));
                  })
                }
              >
                <LinkSimple size={15} />
                {t('收录当前文件')}
              </button>
            </div>
          )}
          <div className="form-stack">
            {rows.map((item) => (
              <div key={item.id} className="inline-actions">
                <button
                  type="button"
                  className="text-button"
                  onClick={() => {
                    setOpen(false);
                    onOpen(item.projectId, item.id);
                  }}
                >
                  {item.title} · {item.projectTitle}
                </button>
                {canEdit && (
                  <button
                    type="button"
                    className="icon-button"
                    aria-label={t('移出项目收录')}
                    disabled={busy}
                    onClick={() =>
                      void run(async (signal) => {
                        await api(root + '/' + item.id, { method: 'DELETE', signal });
                        if (!signal.aborted)
                          setRows((current) => current.filter((row) => row.id !== item.id));
                      })
                    }
                  >
                    <X size={14} />
                  </button>
                )}
              </div>
            ))}
          </div>
          {!busy && !error && !rows.length && (
            <p className="control-note">{t('当前项目没有可打开的收录文件。')}</p>
          )}
          {next && (
            <button
              type="button"
              className="text-button"
              disabled={busy}
              onClick={() =>
                void run(async (signal) => {
                  const page = await api<Page>(root + '?after=' + next, { signal });
                  if (signal.aborted) return;
                  setRows((current) => [...current, ...page.documents]);
                  setNext(page.next);
                })
              }
            >
              {t('加载更多')}
            </button>
          )}
          {message && <p role="status">{message}</p>}
          <InlineError message={error} />
        </Modal>
      )}
    </>
  );
}
