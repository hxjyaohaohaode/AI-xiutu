import { useState } from 'react';
import { ArrowClockwise } from '@phosphor-icons/react';
import { t } from '../i18n';
import type { chartSourceUpdates } from './chart-source-updates';

export function ChartUpdatesPanel({
  updates,
  disabled,
  onApply,
}: {
  updates: NonNullable<ReturnType<typeof chartSourceUpdates>>;
  disabled: boolean;
  onApply: (keys: string[]) => void;
}) {
  const [excluded, setExcluded] = useState<string[]>([]);
  const keys = updates.pending
    .filter((p) => p.snapshot && !excluded.includes(p.key))
    .map((p) => p.key);
  return (
    <aside className="document-source-update">
      <details>
        <summary>
          {t('更新差异预览')} · {updates.count}
        </summary>
        {updates.pending.map((p) => (
          <div key={p.key}>
            <label>
              <input
                type="checkbox"
                checked={keys.includes(p.key)}
                disabled={disabled || !p.snapshot}
                onChange={(e) =>
                  setExcluded((old) =>
                    e.target.checked ? old.filter((x) => x !== p.key) : [...old, p.key],
                  )
                }
              />
              {p.label} · {p.source}
            </label>
            <small>{p.error || t('{v0} 个数值变化', { v0: p.count })}</small>
            {p.examples.length > 0 && (
              <ul>
                {p.examples.map((v, i) => (
                  <li key={i}>{v}</li>
                ))}
              </ul>
            )}
          </div>
        ))}
      </details>
      <button
        type="button"
        className="text-button"
        disabled={disabled || !keys.length}
        onClick={() => onApply(keys)}
      >
        <ArrowClockwise size={15} />
        {t('更新引用的图表')}
      </button>
    </aside>
  );
}
