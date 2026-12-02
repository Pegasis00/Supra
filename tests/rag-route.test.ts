import assert from 'node:assert/strict';
import test from 'node:test';
import { NextRequest } from 'next/server';
import { POST } from '../app/api/rag/chat/route';

type Fixture = { sql?: unknown[][]; products?: unknown[]; modelMessages?: Record<string, unknown>[]; key?: boolean };
async function ask(question: unknown, fixture: Fixture = {}) {
  const savedFetch = globalThis.fetch;
  const savedEnv = { url: process.env.NEXT_PUBLIC_SUPABASE_URL, anon: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY, key: process.env.OPENROUTER_API_KEY };
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://fixture.supabase.co';
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'fixture-anon';
  if (fixture.key) process.env.OPENROUTER_API_KEY = 'fixture-model-key'; else delete process.env.OPENROUTER_API_KEY;
  const calls: { path: string; body: Record<string, unknown> }[] = [];
  let sqlIndex = 0, modelIndex = 0;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) : {};
    calls.push({ path: url.pathname, body });
    if (url.pathname === '/auth/v1/user') return Response.json({ id: '00000000-0000-4000-8000-000000000001' });
    if (url.pathname.endsWith('/chat_run_sql')) return Response.json(fixture.sql?.[sqlIndex++] ?? []);
    if (url.pathname.endsWith('/find_product')) return Response.json(fixture.products ?? []);
    if (url.pathname.endsWith('/chat_schema_description')) return Response.json([{ view: 'v_sales_bills', description: 'One row per bill.', columns: [{ name: 'total', type: 'numeric', comment: 'Rupees' }, { name: 'is_cancelled', type: 'boolean' }] }]);
    if (url.pathname.endsWith('/chat/completions')) {
      const message = fixture.modelMessages?.[modelIndex++];
      if (!message) throw new Error('Unexpected additional model call');
      return Response.json({ id: 'fixture', object: 'chat.completion', created: 0, model: 'fixture', choices: [{ index: 0, message, finish_reason: message.tool_calls ? 'tool_calls' : 'stop' }] });
    }
    throw new Error('Unexpected network request: ' + url.origin + url.pathname);
  }) as typeof fetch;
  try {
    const response = await POST(new NextRequest('http://localhost/api/rag/chat', { method: 'POST', headers: { authorization: 'Bearer fixture-token', 'content-type': 'application/json' }, body: JSON.stringify(question === null ? null : { question }) }));
    return { status: response.status, text: await response.text(), calls };
  } finally {
    globalThis.fetch = savedFetch;
    for (const [key, value] of Object.entries({ NEXT_PUBLIC_SUPABASE_URL: savedEnv.url, NEXT_PUBLIC_SUPABASE_ANON_KEY: savedEnv.anon, OPENROUTER_API_KEY: savedEnv.key })) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
  }
}

test('RAG route rejects null JSON with a client error', async () => {
  assert.equal((await ask(null)).status, 400);
});

test('exact bill requests make zero model calls and clarify duplicate financial years', async () => {
  const result = await ask('bill 12', { sql: [[
    { id: 'one', bill_no: 12, financial_year: '2026-27', party_name: 'A', bill_date: '2026-12-01' },
    { id: 'two', bill_no: 12, financial_year: '2025-26', party_name: 'B', bill_date: '2025-12-01' },
  ]] });
  assert.match(result.text, /Which financial year/);
  assert.equal(result.calls.filter(call => call.path.endsWith('/chat_run_sql')).length, 1);
  assert.equal(result.calls.filter(call => call.path.endsWith('/chat/completions')).length, 0);
});

test('stock request clarifies fuzzy candidates without inventing a stock count', async () => {
  const result = await ask('stock of notebook', { products: [{ id: 'a', name: 'Notebook 172', score: 0.8, current_stock: 100 }, { id: 'b', name: 'Notebook 196', score: 0.7, current_stock: 200 }] });
  assert.match(result.text, /confirm the exact product/);
  assert.doesNotMatch(result.text, /units in stock/);
  assert.equal(result.calls.filter(call => call.path.endsWith('/chat_run_sql')).length, 0);
});

test('model answers require successful tools and receive compact evidence', async () => {
  const result = await ask('total sales this month', { key: true, sql: [[{ total: 123 }]], modelMessages: [
    { role: 'assistant', content: null, tool_calls: [{ id: 'tool-1', type: 'function', function: { name: 'run_sql', arguments: JSON.stringify({ q: 'select sum(total) as total from v_sales_bills where not is_cancelled' }) } }] },
    { role: 'assistant', content: 'Sales total: ₹123.' },
  ] });
  assert.match(result.text, /Sales total/);
  const requests = result.calls.filter(call => call.path.endsWith('/chat/completions'));
  assert.equal(requests.length, 2);
  assert.equal(requests[0].body.tool_choice, 'required');
  assert.equal(requests[0].body.max_tokens, 700);
  const messages = requests[1].body.messages as { role: string; content: string }[];
  assert.match(messages.find(message => message.role === 'tool')!.content, /"shown_rows":1/);
});

test('model responses without a lookup are rejected instead of rendered as verified facts', async () => {
  const result = await ask('total sales this year', { key: true, modelMessages: [{ role: 'assistant', content: 'Your sales are ₹999999.' }] });
  assert.match(result.text, /No successful record lookup/);
  assert.doesNotMatch(result.text, /Your sales are/);
});

test('unsafe model SQL is blocked before the database RPC', async () => {
  const result = await ask('sales total', { key: true, modelMessages: [
    { role: 'assistant', content: null, tool_calls: [{ id: 'unsafe', type: 'function', function: { name: 'run_sql', arguments: JSON.stringify({ q: 'delete from sales_invoices' }) } }] },
    { role: 'assistant', content: 'Deleted.' },
  ] });
  assert.equal(result.calls.filter(call => call.path.endsWith('/chat_run_sql')).length, 0);
  assert.match(result.text, /No successful record lookup/);
  assert.doesNotMatch(result.text, /Deleted\./);
});

test('purchase evidence links identify purchase bills', async () => {
  const result = await ask('show recent purchase invoices', { key: true, sql: [[{ id: 'purchase-id', bill_no: 'P-1', party_name: 'Supplier' }]], modelMessages: [
    { role: 'assistant', content: null, tool_calls: [{ id: 'purchase', type: 'function', function: { name: 'run_sql', arguments: JSON.stringify({ q: "select id,bill_no,party_name from v_purchase_bills where status = 'confirmed' limit 5" }) } }] },
    { role: 'assistant', content: 'Purchase bill P-1 from Supplier.' },
  ] });
  assert.match(result.text, /"kind":"purchase"/);
});
