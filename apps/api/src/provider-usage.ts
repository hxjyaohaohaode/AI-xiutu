import type { FastifyInstance } from 'fastify';
import type { Database } from '@ai-xiutu/db';
import { z } from 'zod';
import { HttpError, requireOperator } from './core.js';

const daySeconds = 86_400;
const days = 30;
const timestamp = z.number().int().nonnegative().max(253_402_300_799);
const count = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const money = z.object({ value: z.number().finite(), currency: z.string().regex(/^[a-z]{3}$/i) });
const usage = z.object({ input_tokens: count, output_tokens: count, num_model_requests: count });
type Charge = z.infer<typeof money>;
type Bucket<T> = { start_time: number; end_time: number; results: T[] };
type State =
  'unconfigured' | 'permission_required' | 'temporarily_unavailable' | 'invalid_response';

function addCharges(entries: Charge[]) {
  const totals = new Map<string, number>();
  for (const entry of entries) {
    const currency = entry.currency.toUpperCase();
    totals.set(currency, (totals.get(currency) ?? 0) + entry.value);
  }
  return Array.from(totals, ([currency, value]) => ({ currency, value }));
}

function addUsage(entries: z.infer<typeof usage>[]) {
  return entries.reduce(
    (sum, row) => ({
      requests: sum.requests + row.num_model_requests,
      inputTokens: sum.inputTokens + row.input_tokens,
      outputTokens: sum.outputTokens + row.output_tokens,
    }),
    { requests: 0, inputTokens: 0, outputTokens: 0 },
  );
}

export function createProviderUsageReader({
  key,
  fetcher = fetch,
  now = Date.now,
}: {
  key: string;
  fetcher?: typeof fetch;
  now?: () => number;
}) {
  let cached: { start: number; expires: number; result: ReturnType<typeof read> } | undefined;

  async function readBuckets<T>(
    path: 'costs' | 'usage/completions',
    result: z.ZodType<T>,
    start: number,
    end: number,
  ) {
    const schema = z.object({
      data: z
        .array(
          z.object({
            start_time: timestamp,
            end_time: timestamp,
            results: z.array(result).max(500),
          }),
        )
        .max(days),
      has_more: z.boolean(),
      next_page: z.string().min(1).max(1024).nullish(),
    });
    const signal = AbortSignal.timeout(7_000);
    const buckets: Bucket<T>[] = [];
    const seen = new Set<number>();
    const cursors = new Set<string>();
    let cursor: string | undefined;
    try {
      for (let page = 0; page < 4; page++) {
        const url = new URL(`/v1/organization/${path}`, 'https://api.openai.com');
        url.search = new URLSearchParams({
          start_time: String(start),
          end_time: String(end),
          bucket_width: '1d',
          limit: String(days),
        }).toString();
        if (cursor) url.searchParams.set('page', cursor);
        const response = await fetcher(url, {
          headers: { Authorization: `Bearer ${key}` },
          redirect: 'error',
          signal,
        });
        if (!response.ok) {
          await response.body?.cancel().catch(() => undefined);
          return {
            state: (response.status === 401 || response.status === 403
              ? 'permission_required'
              : 'temporarily_unavailable') as State,
          };
        }
        const parsed = schema.safeParse(await response.json());
        if (!parsed.success) return { state: 'invalid_response' as const };
        for (const row of parsed.data.data) {
          if (
            row.start_time < start ||
            row.start_time >= end ||
            row.end_time <= row.start_time ||
            seen.has(row.start_time)
          )
            return { state: 'invalid_response' as const };
          seen.add(row.start_time);
          buckets.push(row);
        }
        if (!parsed.data.has_more) return { state: 'available' as const, buckets };
        if (!parsed.data.next_page || cursors.has(parsed.data.next_page)) break;
        cursor = parsed.data.next_page;
        cursors.add(cursor);
      }
      return { state: 'invalid_response' as const };
    } catch {
      return { state: 'temporarily_unavailable' as const };
    }
  }

  async function read(start: number, end: number) {
    if (!key)
      return {
        costs: { state: 'unconfigured' as const },
        completions: { state: 'unconfigured' as const },
        start,
        end,
        checkedAt: new Date(now()).toISOString(),
      };
    const [costs, completions] = await Promise.all([
      readBuckets('costs', z.object({ amount: money }), start, end),
      readBuckets('usage/completions', usage, start, end),
    ]);
    return {
      start,
      end,
      checkedAt: new Date(now()).toISOString(),
      costs:
        costs.state === 'available'
          ? {
              state: costs.state,
              totals: addCharges(
                costs.buckets.flatMap((bucket) => bucket.results.map((entry) => entry.amount)),
              ),
              daily: costs.buckets.map((bucket) => ({
                start: bucket.start_time,
                totals: addCharges(bucket.results.map((entry) => entry.amount)),
              })),
            }
          : { state: costs.state },
      completions:
        completions.state === 'available'
          ? {
              state: completions.state,
              totals: addUsage(completions.buckets.flatMap((bucket) => bucket.results)),
            }
          : { state: completions.state },
    };
  }

  return () => {
    const end = Math.floor(now() / 1000);
    const start = Math.floor(end / daySeconds) * daySeconds - (days - 1) * daySeconds;
    if (cached?.start === start && cached.expires > now()) return cached.result;
    const result = read(start, end);
    const entry = { start, result, expires: now() + 15_000 };
    cached = entry;
    void result.then((report) => {
      if (report.costs.state === 'available' && report.completions.state === 'available')
        entry.expires = now() + 60_000;
    });
    return result;
  };
}

export function registerProviderUsage(
  app: FastifyInstance,
  db: Database,
  env = process.env,
  fetcher?: typeof fetch,
) {
  const read = createProviderUsageReader({
    key: (env.OPENAI_ADMIN_API_KEY || env.OPENAI_API_KEY || '').trim(),
    fetcher,
  });
  app.get('/v1/ops/openai-usage', async (req, reply) => {
    const user = requireOperator(req);
    async function authorize() {
      const permitted = await db.query(
        "SELECT 1 FROM operator_users o JOIN users u ON u.id=o.user_id WHERE o.user_id=$1 AND o.manages_accounts AND u.status='active'",
        [user.id],
      );
      if (!permitted.rowCount)
        throw new HttpError(403, 'ACCOUNT_ADMIN_REQUIRED', '仅账号管理员可以查看供应商账单');
    }
    await authorize();
    const report = await read();
    await authorize();
    reply.header('Cache-Control', 'no-store');
    return report;
  });
}
