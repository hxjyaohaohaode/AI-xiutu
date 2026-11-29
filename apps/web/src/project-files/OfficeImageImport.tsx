import { useEffect, useRef, useState } from 'react';
import { api, errorMessage } from '../lib/api';
import type { Artwork, Asset } from '../lib/types';
import {
  fetchRevisionPng,
  revisionRenderLimitLabels,
  revisionRenderState,
  validateRevisionRenderInfo,
  type RevisionReference,
  type RevisionRenderInfo,
} from '../components/revision-tools-model';
import { t } from '../i18n';

export function OfficeImageImport({
  projectId,
  onReady,
}: {
  projectId: string;
  onReady: (asset: Asset) => void;
}) {
  const [open, setOpen] = useState(false),
    [works, setWorks] = useState<Artwork[]>([]),
    [work, setWork] = useState('');
  const [versions, setVersions] = useState<RevisionReference[]>([]),
    [version, setVersion] = useState('');
  const [before, setBefore] = useState<number | null>(null),
    [next, setNext] = useState<number | null>(null);
  const [info, setInfo] = useState<RevisionRenderInfo | null>(null);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [limit, setLimit] = useState(0);
  const current = useRef<AbortController | null>(null);
  useEffect(() => {
    const c = new AbortController();
    api<{ limits: { maxUploadBytes: number } }>('/public-config', { signal: c.signal })
      .then((r) => {
        if (!c.signal.aborted) setLimit(r.limits.maxUploadBytes);
      })
      .catch((e) => {
        if (!c.signal.aborted) setError(errorMessage(e));
      });
    return () => {
      c.abort();
      current.current?.abort();
    };
  }, [projectId]);
  useEffect(() => {
    if (!open) return;
    const c = new AbortController();
    api<{ artworks: Artwork[] }>('/projects/' + projectId, { signal: c.signal })
      .then((r) => {
        if (!c.signal.aborted) setWorks(r.artworks);
      })
      .catch((e) => {
        if (!c.signal.aborted) setError(errorMessage(e));
      });
    return () => c.abort();
  }, [open, projectId]);
  useEffect(() => {
    if (!work) return;
    const c = new AbortController();
    api<{ revisions: RevisionReference[]; page: { nextBeforeVersion: number | null } }>(
      '/artworks/' +
        work +
        '/revisions?summary=true&limit=20' +
        (before ? '&beforeVersion=' + before : ''),
      { signal: c.signal },
    )
      .then((r) => {
        if (c.signal.aborted) return;
        setVersions((old) => (before ? [...old, ...r.revisions] : r.revisions));
        setNext(r.page.nextBeforeVersion);
        if (!before) setVersion(r.revisions[0]?.id ?? '');
      })
      .catch((e) => {
        if (!c.signal.aborted) setError(errorMessage(e));
      });
    return () => c.abort();
  }, [work, before]);
  const revision = versions.find((r) => r.id === version);
  useEffect(() => {
    setInfo(null);
    if (!revision) return;
    const c = new AbortController();
    api('/artworks/' + revision.artworkId + '/revisions/' + revision.id + '/render-info', {
      signal: c.signal,
    })
      .then((raw) => {
        if (!c.signal.aborted) setInfo(validateRevisionRenderInfo(raw, revision));
      })
      .catch((e) => {
        if (!c.signal.aborted) setError(errorMessage(e));
      });
    return () => c.abort();
  }, [revision]);
  async function upload(file?: File) {
    if (
      current.current ||
      !limit ||
      (!file && (!info || info.revisionId !== version || revisionRenderState(info) !== 'available'))
    )
      return;
    const c = new AbortController();
    current.current = c;
    setBusy(true);
    setError('');
    try {
      const blob = file ?? (await fetchRevisionPng(info!, fetch, c.signal));
      if (!blob.size || blob.size > limit) throw new Error(t('图片超过当前项目的上传限制。'));
      const name =
        file?.name ??
        (works.find((w) => w.id === work)?.title ?? t('作品')) +
          ' · V' +
          revision!.version +
          '.png';
      const form = new FormData();
      form.append('file', blob, name);
      const { asset } = await api<{ asset: Asset }>('/projects/' + projectId + '/assets', {
        method: 'POST',
        body: form,
        signal: c.signal,
      });
      if (!c.signal.aborted && asset.projectId === projectId) onReady(asset);
    } catch (e) {
      if (!c.signal.aborted) setError(errorMessage(e));
    } finally {
      if (current.current === c) current.current = null;
      if (!c.signal.aborted) setBusy(false);
    }
  }
  return (
    <div className="office-image-import">
      <label className="office-upload">
        {t('上传本地图片')}
        <input
          type="file"
          aria-label={t('上传本地图片')}
          disabled={!limit || busy}
          accept="image/png,image/jpeg,image/webp"
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = '';
            if (file) void upload(file);
          }}
        />
      </label>
      <details onToggle={(e) => setOpen(e.currentTarget.open)}>
        <summary>{t('从修图作品选取版本')}</summary>
        <div className="inline-actions">
          <select
            aria-label={t('选择修图作品')}
            value={work}
            disabled={busy}
            onChange={(e) => {
              setWork(e.target.value);
              setVersions([]);
              setVersion('');
              setInfo(null);
              setNext(null);
              setBefore(null);
              setError('');
            }}
          >
            <option value="">{t('选择修图作品')}</option>
            {works.map((w) => (
              <option key={w.id} value={w.id}>
                {w.title}
              </option>
            ))}
          </select>
          {versions.length > 0 && (
            <select
              aria-label={t('选择作品版本')}
              disabled={busy}
              value={version}
              onChange={(e) => setVersion(e.target.value)}
            >
              {versions.map((v) => (
                <option key={v.id} value={v.id}>
                  V{v.version}
                </option>
              ))}
            </select>
          )}
          {next && (
            <button
              type="button"
              className="text-button"
              disabled={busy}
              onClick={() => setBefore(next)}
            >
              {t('更早版本')}
            </button>
          )}
          {info?.revisionId === version && (
            <small>
              {info.available && info.output
                ? info.output.width + ' × ' + info.output.height + ' px'
                : info.limits
                    .map((reason) => t(revisionRenderLimitLabels[reason] ?? reason))
                    .join(' · ')}
            </small>
          )}
          <button
            type="button"
            className="text-button"
            disabled={
              busy ||
              !limit ||
              !info ||
              info.revisionId !== version ||
              revisionRenderState(info) !== 'available'
            }
            onClick={() => void upload()}
          >
            {t('使用此版本快照')}
          </button>
        </div>
      </details>
      {busy && <span role="status">{t('正在准备图片')}</span>}
      {error && <span role="alert">{t(error)}</span>}
    </div>
  );
}
