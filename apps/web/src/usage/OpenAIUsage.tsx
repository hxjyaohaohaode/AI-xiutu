import { useState } from 'react';
import { ArrowsClockwise } from '@phosphor-icons/react';
import { Busy, InlineError } from '../components/Ui';
import { formatNumber, t, useLocale } from '../i18n';
import { MotionDetails } from '../motion/Presence';
import { useUsageResource } from './useUsageResource';

type Charge = { currency: string; value: number };
type Unavailable = {
  state: 'unconfigured' | 'permission_required' | 'temporarily_unavailable' | 'invalid_response';
};
type ProviderReport = {
  start: number;
  end: number;
  checkedAt: string;
  costs:
    | { state: 'available'; totals: Charge[]; daily: { start: number; totals: Charge[] }[] }
    | Unavailable;
  completions:
    | {
        state: 'available';
        totals: { requests: number; inputTokens: number; outputTokens: number };
      }
    | Unavailable;
};
const stateCopy = {
  unconfigured: '尚未配置 OpenAI 密钥。',
  permission_required: '当前密钥没有组织账单权限。请在服务端配置 OpenAI 组织 Admin API 密钥。',
  temporarily_unavailable: 'OpenAI 账单暂时无法读取。',
  invalid_response: 'OpenAI 返回的记录不完整，请稍后重新读取。',
} satisfies Record<Unavailable['state'], string>;

export function OpenAIUsage({ identity }: { identity: string }) {
  const locale = useLocale();
  const [revision, setRevision] = useState(0);
  const { data, error, loading } = useUsageResource<ProviderReport>(
    '/ops/openai-usage',
    identity,
    String(revision),
  );
  const date = (seconds: number) =>
    new Date(seconds * 1000).toLocaleDateString(locale, { timeZone: 'UTC' });
  const currency = (rows: Charge[]) =>
    rows
      .map(({ currency, value }) =>
        formatNumber(value, {
          style: 'currency',
          currency,
          maximumFractionDigits: 6,
        }),
      )
      .join(' · ');
  return (
    <section className="usage-card usage-openai" aria-label={t('OpenAI 组织账单')}>
      <header className="usage-section-heading">
        <h2>{t('OpenAI 组织账单')}</h2>
        <button
          type="button"
          className="button button-secondary"
          disabled={loading}
          onClick={() => setRevision((value) => value + 1)}
        >
          <ArrowsClockwise size={17} />
          {t('同步账单')}
        </button>
      </header>
      {loading && <Busy label={t('正在读取 OpenAI 账单')} />}
      <InlineError message={error} />
      {data && (
        <>
          <p className="usage-context-label">
            {date(data.start)} — {date(data.end)} UTC ·{' '}
            {t('上次同步 {v0}', {
              v0: new Date(data.checkedAt).toLocaleTimeString(locale, {
                hour: '2-digit',
                minute: '2-digit',
              }),
            })}
          </p>
          <dl className="usage-provider-totals">
            <div>
              <dt>{t('组织费用')}</dt>
              <dd>
                {data.costs.state === 'available'
                  ? currency(data.costs.totals) || t('该期间没有费用记录')
                  : t(stateCopy[data.costs.state])}
              </dd>
            </div>
            <div>
              <dt>{t('文本请求')}</dt>
              <dd>
                {data.completions.state === 'available'
                  ? formatNumber(data.completions.totals.requests)
                  : t(stateCopy[data.completions.state])}
              </dd>
            </div>
            {data.completions.state === 'available' && (
              <>
                <div>
                  <dt>{t('输入令牌')}</dt>
                  <dd>{formatNumber(data.completions.totals.inputTokens)}</dd>
                </div>
                <div>
                  <dt>{t('输出令牌')}</dt>
                  <dd>{formatNumber(data.completions.totals.outputTokens)}</dd>
                </div>
              </>
            )}
          </dl>
          {data.costs.state === 'available' &&
            data.costs.daily.some((row) => row.totals.length) && (
              <MotionDetails className="usage-small-details">
                <summary>{t('按日查看费用')}</summary>
                <dl className="usage-provider-days">
                  {[...data.costs.daily]
                    .sort((a, b) => b.start - a.start)
                    .filter((row) => row.totals.length > 0)
                    .map((row) => (
                      <div key={row.start}>
                        <dt>{date(row.start)}</dt>
                        <dd>{currency(row.totals)}</dd>
                      </div>
                    ))}
                </dl>
              </MotionDetails>
            )}
        </>
      )}
    </section>
  );
}
