import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createProviderUsageReader } from '../src/provider-usage.js';

const clock = Date.parse('2026-11-28T10:00:00Z');

test('provider billing reads only the fixed OpenAI endpoints and shares one complete paged result', async () => {
  const reads: string[] = [];
  const read = createProviderUsageReader({
    key: 'fixture-only-admin-key',
    now: () => clock,
    fetcher: async (input, init) => {
      const url = new URL(String(input));
      assert.equal(url.origin, 'https://api.openai.com');
      assert.equal(url.searchParams.get('bucket_width'), '1d');
      assert.equal(init?.redirect, 'error');
      assert.equal(
        new Headers(init?.headers).get('Authorization'),
        'Bearer fixture-only-admin-key',
      );
      const start = Number(url.searchParams.get('start_time'));
      const second = url.searchParams.get('page') === 'page-2';
      reads.push(url.pathname + (second ? ':2' : ''));
      const costs = url.pathname.endsWith('/costs');
      const results = costs
        ? [{ amount: { value: second ? 0.125 : 1.25, currency: 'usd' }, project_id: 'private-id' }]
        : [
            {
              input_tokens: 200,
              output_tokens: 20,
              num_model_requests: 2,
              api_key_id: 'private-id',
            },
          ];
      const day = start + (second ? 86_400 : 0);
      return Response.json({
        data: [{ start_time: day, end_time: day + 86_400, results }],
        has_more: costs && !second,
        next_page: costs && !second ? 'page-2' : null,
      });
    },
  });
  const [first, shared] = await Promise.all([read(), read()]);
  assert.deepEqual(reads.sort(), [
    '/v1/organization/costs',
    '/v1/organization/costs:2',
    '/v1/organization/usage/completions',
  ]);
  assert.strictEqual(first, shared);
  assert.equal(first.costs.state, 'available');
  assert.equal(first.completions.state, 'available');
  assert.deepEqual(first.costs.totals, [{ currency: 'USD', value: 1.375 }]);
  assert.deepEqual(first.completions.totals, { requests: 2, inputTokens: 200, outputTokens: 20 });
  assert.doesNotMatch(JSON.stringify(first), /private-id|fixture-only-admin-key/);
  assert.strictEqual(await read(), first);
});

test('provider billing distinguishes missing access and rejects incomplete pages', async () => {
  const missing = await createProviderUsageReader({
    key: '',
    now: () => clock,
    fetcher: async () => {
      throw new Error('unconfigured billing called provider');
    },
  })();
  assert.equal(missing.costs.state, 'unconfigured');
  const partial = await createProviderUsageReader({
    key: 'fixture-key',
    now: () => clock,
    fetcher: async (input) =>
      String(input).includes('/costs')
        ? new Response(null, { status: 403 })
        : Response.json({ data: [], has_more: true, next_page: 'repeated' }),
  })();
  assert.deepEqual(partial.costs, { state: 'permission_required' });
  assert.deepEqual(partial.completions, { state: 'invalid_response' });
});
