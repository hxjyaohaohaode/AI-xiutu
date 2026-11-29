import { useState } from 'react';
import { t } from '../i18n';
import { send, useRemote, type Action, type Post } from './model';
export function Portfolio({ tick, run, version }: { tick: number; run: Action; version: number }) {
  const works = useRemote<{ items: Post[] }>('/social/posts?feed=mine&limit=60', tick),
    saved = useRemote<{ posts: string[] }>('/social/me/featured', tick);
  const [draft, setDraft] = useState<{ version: number; ids: string[] }>(),
    selected = draft?.ids ?? saved?.value?.posts ?? [];
  const names = new Map(
    works?.value?.items
      .filter((p) => p.state === 'published' && p.kind === 'work')
      .map((p) => [p.id, p.title]),
  );
  function change(ids: string[]) {
    setDraft({ version: draft?.version ?? version, ids });
  }
  function move(index: number, step: number) {
    const update = [...selected];
    [update[index], update[index + step]] = [update[index + step]!, update[index]!];
    change(update);
  }
  return (
    <details>
      <summary>{t('主页代表作')}</summary>
      {Array.from(names).map(([id, title]) => (
        <label className="community-check" key={id}>
          <input
            type="checkbox"
            checked={selected.includes(id)}
            onChange={(e) =>
              change(e.target.checked ? [...selected, id] : selected.filter((v) => v !== id))
            }
          />
          {title}
        </label>
      ))}
      {selected.map((id, i) => (
        <div className="community-line" key={id}>
          {names.get(id) ?? t('作品')}
          <button disabled={!i} onClick={() => move(i, -1)}>
            {t('上移')}
          </button>
          <button disabled={i === selected.length - 1} onClick={() => move(i, 1)}>
            {t('下移')}
          </button>
        </div>
      ))}
      {draft && (
        <div className="community-line">
          <button
            onClick={() =>
              void run(async () => {
                await send('PUT', '/me/featured', {
                  posts: selected,
                  expectedVersion: draft.version,
                });
                setDraft(undefined);
              })
            }
          >
            {t('保存展示顺序')}
          </button>
          <button onClick={() => setDraft(undefined)}>{t('取消')}</button>
        </div>
      )}
    </details>
  );
}
