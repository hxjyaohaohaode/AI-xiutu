import { useState } from 'react';
import { api, jsonRequest } from '../lib/api';
import { t } from '../i18n';
import { useRemote, type Action } from './model';
type Case = {
  id: string;
  kind: string;
  category: string;
  reason: string;
  state: string;
  evidence: { kind: string; excerpt: string }[];
  review_reason: string;
  appeal: string;
  review_result: string;
};
export function CaseReview({ tick, run }: { tick: number; run: Action }) {
  const [open, setOpen] = useState(false),
    queue = useRemote<{ items: Case[] }>(open ? '/ops/community-cases' : null, tick);
  return (
    <details onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>{t('社区审核')}</summary>
      {queue?.error && <p role="alert">{queue.error}</p>}
      {queue?.value?.items
        .filter((c) => c.state === 'open' || c.state === 'appealed')
        .map((c) => (
          <form
            className="community-card"
            key={c.id}
            onSubmit={(e) => {
              e.preventDefault();
              const d = new FormData(e.currentTarget);
              void run(async () => {
                await api(
                  '/ops/community-cases/' + c.id,
                  jsonRequest('PUT', { decision: d.get('decision'), reason: d.get('reason') }),
                );
              });
            }}
          >
            <b>
              {t('举报回执')} · {c.id.slice(0, 8)}
            </b>
            <p>{c.reason}</p>
            {c.evidence.map((x, i) => (
              <blockquote key={i}>{x.excerpt}</blockquote>
            ))}
            {c.review_reason && <p>{c.review_reason}</p>}
            {c.appeal && <p>{c.appeal}</p>}
            <select name="decision" aria-label={t('审核决定')}>
              {(c.state === 'appealed'
                ? [
                    ['confirm', '维持原决定'],
                    ['reverse', '更正原决定'],
                  ]
                : [
                    ['uphold', '采纳举报'],
                    ['dismiss', '不采纳举报'],
                  ]
              ).map(([v, l]) => (
                <option key={v} value={v}>
                  {t(l!)}
                </option>
              ))}
            </select>
            <label>
              {t('审核理由')}
              <textarea name="reason" required minLength={2} maxLength={1000} />
            </label>
            <button>{t('提交审核结果')}</button>
          </form>
        ))}
    </details>
  );
}
