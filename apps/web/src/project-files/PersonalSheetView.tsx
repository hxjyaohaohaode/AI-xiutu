import { useEffect, useRef, useState } from 'react';
import { api, errorMessage } from '../lib/api';
import { t } from '../i18n';
import {
  sheetViewFits,
  type PersonalSheetView,
  type SheetView,
} from '@ai-xiutu/contracts/office-data';

export function personalViewOf(settings: SheetView): PersonalSheetView {
  const { form, mode, ...scope } = settings;
  return { ...scope, mode: mode === 'form' ? 'grid' : mode };
}

export function PersonalViewControls({
  docId,
  settings,
  personal,
  change,
  columns,
}: {
  docId: string;
  settings: SheetView;
  personal: PersonalSheetView | null;
  change: (s: PersonalSheetView | null) => void;
  columns: number;
}) {
  const [version, setVersion] = useState(0),
    [saved, setSaved] = useState(''),
    [message, status] = useState(''),
    [busy, working] = useState(false);
  const ticket = useRef(0);
  useEffect(
    () => () => {
      ticket.current++;
    },
    [docId],
  );
  const path = '/documents/' + docId + '/my-sheet-view';
  type Result = { view: { version: number; settings: PersonalSheetView } | null };
  async function load() {
    const n = ++ticket.current;
    working(true);
    status('');
    try {
      const { view } = await api<Result>(path);
      if (ticket.current !== n) return;
      const fits = view && sheetViewFits(view.settings, columns);
      setVersion(view?.version ?? 0);
      setSaved(fits ? JSON.stringify(view.settings) : '');
      change(fits ? view.settings : personalViewOf(settings));
      if (view && !fits) status(t('数据列已变化，请重新选择'));
    } catch (e) {
      if (ticket.current === n) status(errorMessage(e));
    } finally {
      if (ticket.current === n) working(false);
    }
  }
  async function store() {
    if (!personal) return;
    const n = ++ticket.current;
    working(true);
    status('');
    try {
      const { view } = await api<Result>(path, {
        method: 'PUT',
        body: JSON.stringify({ expectedVersion: version, settings: personal }),
      });
      if (ticket.current === n && view) {
        setVersion(view.version);
        setSaved(JSON.stringify(personal));
        status(t('个人视图已保存'));
      }
    } catch (e) {
      if (ticket.current === n) status(errorMessage(e));
    } finally {
      if (ticket.current === n) working(false);
    }
  }
  return (
    <details className="sheet-personal">
      <summary>{t(personal ? '个人筛选视图' : '筛选视图')}</summary>
      <div className="inline-actions">
        <button
          type="button"
          className="text-button"
          aria-pressed={!personal}
          disabled={busy}
          onClick={() => {
            change(null);
            status('');
          }}
        >
          {t('公共视图')}
        </button>
        <button
          type="button"
          className="text-button"
          aria-pressed={!!personal}
          disabled={busy || !!personal}
          onClick={() => void load()}
        >
          {t('个人筛选视图')}
        </button>
        {personal && (
          <>
            <button
              type="button"
              className="text-button"
              disabled={busy || JSON.stringify(personal) === saved}
              onClick={() => void store()}
            >
              {t('保存我的视图')}
            </button>
            <button
              type="button"
              className="text-button"
              disabled={busy}
              onClick={() => void load()}
            >
              {t('重新读取个人视图')}
            </button>
          </>
        )}
      </div>
      {message && <output aria-live="polite">{message}</output>}
    </details>
  );
}
