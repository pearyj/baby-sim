import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { randomUUID } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';
import type { VercelRequest, VercelResponse } from '@vercel/node';
import './helpers/api-env';
import { supabaseAdmin } from '../api/supabaseAdmin';
import imageHandler from '../api/image';
import chatHandler from '../api/chat';
import creditsHandler from '../api/credits';
import webhookHandler from '../api/webhook';
import { setVerifiedWallet } from '../api/walletAuth';
import { stripe } from '../api/paymentShared';
import { PassThrough } from 'node:stream';
import { EventEmitter } from 'node:events';

// Dummy credentials only. All network access and storage are replaced below;
// SQL functions execute in a real local Postgres engine.
test('browser request → API → PostgreSQL ledger → provider → response', async t => {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec(`create role anon; create role authenticated; create role service_role;
    create table credits(id bigserial primary key, anon_id text, email text, credits numeric, currency text, amount integer, stripe_session text);
    create table purchases(id bigserial primary key, anon_id text, email text, credits numeric, currency text, amount integer, stripe_session text);`);
  await db.exec(fs.readFileSync(new URL('../scripts/migrations/20261101-generation-billing.sql', import.meta.url), 'utf8'));
  const rpc = supabaseAdmin.rpc;
  const from = supabaseAdmin.from;
  const storageDescriptor = Object.getOwnPropertyDescriptor(supabaseAdmin, 'storage');
  const fetch = globalThis.fetch;
  t.after(() => {
    supabaseAdmin.rpc = rpc; supabaseAdmin.from = from;
    if (storageDescriptor) Object.defineProperty(supabaseAdmin, 'storage', storageDescriptor);
    else delete (supabaseAdmin as unknown as Record<string, unknown>).storage;
    globalThis.fetch = fetch;
  });
  let providerCalls = 0, providerFails = false, storageFails = false;
  const providerResponse = { choices: [{ message: { content: '{"outcome":"A warm family moment."}' }, finish_reason: 'stop' }] };
  globalThis.fetch = (async (url: string | URL | Request) => {
    const target = String(url);
    if (target.includes('/chat/completions')) { providerCalls++; return Response.json(providerFails ? { error: 'unavailable' } : providerResponse, { status: providerFails ? 503 : 200 }); }
    if (target.includes('/images/generations')) { providerCalls++; return Response.json(providerFails ? { error: 'unavailable' } : { data: [{ url: 'https://images.example.test/portrait.png' }] }, { status: providerFails ? 503 : 200 }); }
    if (target === 'https://images.example.test/portrait.png') return new Response(new Uint8Array([137, 80, 78, 71]));
    throw new Error(`Unexpected network access in test: ${target}`);
  }) as typeof globalThis.fetch;
  supabaseAdmin.rpc = (async (name: string, args: Record<string, unknown>) => {
    try {
      const entries = Object.entries(args);
      const params = entries.map(([key], index) => `${key} => $${index + 1}`).join(',');
      const data = await db.query<{ result: unknown }>(`select ${name}(${params}) as result`, entries.map(([, value]) => typeof value === 'object' && value !== null ? JSON.stringify(value) : value));
      return { data: data.rows[0].result, error: null };
    } catch { return { data: null, error: { code: 'database_error' } }; }
  }) as typeof supabaseAdmin.rpc;
  supabaseAdmin.from = ((table: string) => {
    if (table === 'game_sessions') return {
      select: () => ({ eq: () => ({ order: () => ({ limit: async () => ({ data: [], error: null }) }) }) }),
      update: () => ({ eq: async () => ({ error: null }) }),
    };
    if (table === 'generation_jobs') {
      const filters: Record<string, unknown> = {};
      const query = { eq: (key: string, value: unknown) => { filters[key] = value; return query; }, maybeSingle: async () => ({ data: (await db.query('select owner_type,owner_value from generation_jobs where wallet_table=$1 and request_id=$2', [filters.wallet_table, filters.request_id])).rows[0] || null, error: null }) };
      return { select: () => query };
    }
    if (table === 'game_events') return { insert: async () => ({ error: null }) };
    return ({
    select: () => ({ eq: async (column: string, value: unknown) => {
      assert.ok(['credits', 'credits_shadow'].includes(table));
      assert.ok(['email', 'anon_id'].includes(column));
      const data = await db.query(`select credits from ${table} where ${column} = $1`, [value]);
      return { data: data.rows, error: null };
    } }),
    upsert: async (record: { share_ok: boolean }) => { assert.equal(record.share_ok, false); return { error: storageFails ? { code: 'storage_error' } : null }; },
    });
  }) as typeof supabaseAdmin.from;
  Object.defineProperty(supabaseAdmin, 'storage', { configurable: true, value: { from: () => ({
    upload: async () => ({ error: storageFails ? { code: 'storage_error' } : null }),
    getPublicUrl: (key: string) => ({ data: { publicUrl: `https://storage.example.test/${key}` } }),
  }) } });

  const call = async (handler: typeof imageHandler, body: Record<string, unknown>, method = 'POST', query = {}, requestHeaders = {}) => {
    let status = 200, payload: Record<string, unknown> = {}, stream = '';
    const headers: Record<string, unknown> = {};
    const req = { method, body, query, headers: { 'x-forwarded-for': randomUUID(), ...requestHeaders }, socket: {} } as VercelRequest;
    const res = { setHeader: (key: string, value: unknown) => { headers[key] = value; },
      status: (value: number) => { status = value; return res; }, json: (value: unknown) => { payload = value as Record<string, unknown>; return res; },
      write: (value: string) => { stream += value; }, end: (value = '') => { stream += value; },
    } as unknown as VercelResponse;
    await handler(req, res);
    return { status, payload, headers, stream };
  };
  const seed = async (amount: number) => {
    const anonId = `anon_${randomUUID()}`;
    await db.query(`insert into credits(anon_id,email,credits) values($1,'owner@example.com',$2)`, [anonId, amount]);
    return anonId;
  };
  const balance = async (anonId: string) => Number((await db.query<{ credits: string }>('select credits::text from credits where anon_id = $1', [anonId])).rows[0].credits);
  const imageRequest = (anonId: string) => ({ anonId, requestId: randomUUID(), prompt: 'A fictional family portrait', size: '1024x1024' });

  await t.test('unpaid image requests are rejected before the provider is called', async () => {
    const before = providerCalls;
    const result = await call(imageHandler, imageRequest(await seed(0)));
    assert.equal(result.status, 402); assert.equal(providerCalls, before);
  });
  await t.test('public requests cannot select an unmetered external provider', async () => {
    const before = providerCalls;
    const result = await call(chatHandler, { provider: 'gemini-flash', messages: [{ role: 'user', content: 'Return JSON.' }] });
    assert.equal(result.status, 400); assert.equal(providerCalls, before);
  });
  await t.test('free play recovers a closed primary model through the tested Lite fallback', async child => {
    const models: string[] = [];
    child.mock.method(globalThis, 'fetch', async (_: unknown, options: RequestInit) => {
      models.push(JSON.parse(String(options.body)).model);
      return models.length === 1 ? Response.json({ error: { code: 'InvalidEndpoint.ClosedEndpoint' } }, { status: 404 }) : Response.json(providerResponse);
    });
    const result = await call(chatHandler, { provider: 'volcengine', messages: [{ role: 'user', content: 'Return a fictional game JSON outcome.' }] });
    assert.equal(result.status, 200);
    assert.deepEqual(models, ['doubao-seed-character-260628', 'doubao-seed-2-1-lite-260915']);
  });
  await t.test('an unavailable premium model refunds without silently substituting a cheaper model', async child => {
    let calls = 0;
    child.mock.method(globalThis, 'fetch', async () => { calls++; return Response.json({ error: { code: 'InvalidEndpoint.ClosedEndpoint' } }, { status: 404 }); });
    const anonId = await seed(1);
    const result = await call(chatHandler, { anonId, requestId: randomUUID(), provider: 'gemini-pro', messages: [{ role: 'user', content: 'Return a fictional JSON outcome.' }] });
    assert.equal(result.status, 404); assert.equal(calls, 1); assert.equal(await balance(anonId), 1);
  });
  await t.test('a lost settlement acknowledgement recovers a committed portrait without another charge', async child => {
    const normalRpc = supabaseAdmin.rpc;
    let loseAcknowledgement = true;
    child.mock.method(supabaseAdmin, 'rpc', async (...args: Parameters<typeof normalRpc>) => {
      const result = await normalRpc(...args);
      if (args[0] === 'babysim_finish_generation' && args[1]?.p_success === true && loseAcknowledgement) {
        loseAcknowledgement = false; return { data: null, error: { code: 'connection_lost_after_commit' } };
      }
      return result;
    });
    const anonId = await seed(1), body = imageRequest(anonId), before = providerCalls;
    const uncertain = await call(imageHandler, body);
    assert.equal(uncertain.status, 503); assert.equal(uncertain.payload.error, 'credits_unavailable');
    assert.equal(await balance(anonId), 0.85);
    assert.equal((await call(imageHandler, body)).status, 200);
    assert.equal(await balance(anonId), 0.85); assert.equal(providerCalls, before + 1);
  });
  await t.test('a successful portrait costs exactly 0.15; replay uses its stored URL', async () => {
    const anonId = await seed(1); const body = imageRequest(anonId); const before = providerCalls;
    const first = await call(imageHandler, body); const second = await call(imageHandler, body);
    assert.equal(first.status, 200); assert.equal(first.payload.remainingCredits, 0.85);
    assert.equal(second.payload.imageUrl, first.payload.imageUrl);
    assert.equal(await balance(anonId), 0.85); assert.equal(providerCalls, before + 1);
  });
  await t.test('verifying email after a lost portrait response can recover the original anonymous request', async () => {
    const anonId = await seed(1), body = imageRequest(anonId);
    await call(imageHandler, body);
    const calls = providerCalls;
    let cookie = '';
    setVerifiedWallet({ headers: {} } as VercelRequest, { setHeader: (_: string, value: string) => { cookie = value.split(';')[0]; } } as VercelResponse, 'owner@example.com');
    const replay = await call(imageHandler, { ...body, email: 'owner@example.com' }, 'POST', {}, { cookie });
    assert.equal(replay.status, 200); assert.equal(providerCalls, calls);
    assert.equal(await balance(anonId), 0.85);
  });
  await t.test('provider and storage failures both refund their reservation', async () => {
    const anonId = await seed(1); providerFails = true;
    assert.equal((await call(imageHandler, imageRequest(anonId))).status, 502);
    assert.equal(await balance(anonId), 1); providerFails = false; storageFails = true;
    assert.equal((await call(imageHandler, imageRequest(anonId))).status, 502);
    assert.equal(await balance(anonId), 1); storageFails = false;
  });
  await t.test('an unverified email and skipPaywall cannot expose someone else’s credits', async () => {
    const anonId = await seed(0);
    const result = await call(creditsHandler, {}, 'GET', { anonId, email: 'owner@example.com', skipPaywall: 'yes' });
    assert.equal(result.payload.credits, 0);
  });
  await t.test('premium calls require funds and settle once before streaming a response', async () => {
    const messages = [{ role: 'user', content: 'Return a JSON outcome for a parenting game.' }];
    const before = providerCalls;
    const unpaid = await call(chatHandler, { anonId: await seed(0), requestId: randomUUID(), provider: 'gemini-pro', messages });
    assert.equal(unpaid.status, 402); assert.equal(providerCalls, before);
    const anonId = await seed(1);
    const body = { anonId, requestId: randomUUID(), provider: 'gemini-pro', messages, streaming: true };
    const paid = await call(chatHandler, body); const replay = await call(chatHandler, body);
    assert.match(paid.stream, /A warm family moment/); assert.equal(paid.stream, replay.stream);
    assert.equal(await balance(anonId), 0.95); assert.equal(providerCalls, before + 1);
  });
  await t.test('one malformed premium result is repaired inside one charged reservation', async child => {
    const normalFetch = globalThis.fetch;
    let malformed = true;
    child.mock.method(globalThis, 'fetch', async (...args: Parameters<typeof fetch>) => {
      const response = await normalFetch(...args);
      if (malformed && String(args[0]).includes('/chat/completions')) {
        malformed = false;
        const data = await response.json(); data.choices[0].message.content = '{"outcome" "missing colon"}';
        return Response.json(data);
      }
      return response;
    });
    const anonId = await seed(1), before = providerCalls;
    const body = { anonId, requestId: randomUUID(), provider: 'gemini-pro', messages: [{ role: 'user', content: 'Return a fictional JSON outcome.' }] };
    assert.equal((await call(chatHandler, body)).status, 200);
    assert.equal(providerCalls, before + 2); assert.equal(await balance(anonId), 0.95);
    assert.equal((await call(chatHandler, body)).status, 200);
    assert.equal(providerCalls, before + 2); assert.equal(await balance(anonId), 0.95);
    assert.equal((await db.query('select * from generation_jobs where owner_value = $1', [anonId])).rows.length, 1);
  });
  await t.test('closing a paid response still saves its result for recovery without another charge', async child => {
    const normalFetch = globalThis.fetch;
    let release!: () => void, started!: () => void, upstream: AbortSignal | null | undefined;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const ready = new Promise<void>(resolve => { started = resolve; });
    child.mock.method(globalThis, 'fetch', async (...args: Parameters<typeof fetch>) => {
      if (String(args[0]).includes('/chat/completions')) { upstream = args[1]?.signal; started(); await gate; }
      return normalFetch(...args);
    });
    const anonId = await seed(1), before = providerCalls;
    const body = { anonId, requestId: randomUUID(), provider: 'gemini-pro', streaming: true, messages: [{ role: 'user', content: 'Return a fictional JSON outcome.' }] };
    const res = Object.assign(new EventEmitter(), { destroyed: false, writableEnded: false, setHeader: () => {} });
    const pending = chatHandler({ method: 'POST', headers: {}, body } as VercelRequest, res as unknown as VercelResponse);
    await ready; res.destroyed = true; res.emit('close');
    assert.equal(upstream?.aborted, false); release(); await pending;
    assert.equal(await balance(anonId), 0.95);
    assert.match((await call(chatHandler, body)).stream, /A warm family moment/);
    assert.equal(providerCalls, before + 1); assert.equal(await balance(anonId), 0.95);
  });
  await t.test('a failed premium request refunds its reservation', async () => {
    providerFails = true; const anonId = await seed(1);
    const result = await call(chatHandler, { anonId, requestId: randomUUID(), provider: 'gemini-pro', messages: [{ role: 'user', content: 'Return JSON.' }] });
    assert.equal(result.status, 503); assert.equal(await balance(anonId), 1); providerFails = false;
  });
  await t.test('unusable premium game JSON is refunded instead of charged', async () => {
    const original = providerResponse.choices[0].message.content;
    providerResponse.choices[0].message.content = '{"question":"What next?","options":[1,0,0,0]}';
    const anonId = await seed(1);
    const result = await call(chatHandler, { anonId, requestId: randomUUID(), provider: 'gemini-pro', messages: [{ role: 'user', content: 'Return JSON.' }] });
    assert.equal(result.status, 500); assert.equal(await balance(anonId), 1);
    providerResponse.choices[0].message.content = original;
  });
  await t.test('signed delayed-payment webhooks grant credits once; unpaid checkout grants none', async () => {
    const anonId = `anon_${randomUUID()}`;
    const sessionId = `cs_test_${randomUUID()}`;
    async function webhook(type: string, paymentStatus: string) {
      const payload = JSON.stringify({ id: `evt_${randomUUID()}`, object: 'event', type,
        data: { object: { id: sessionId, mode: 'payment', currency: 'usd', payment_status: paymentStatus, amount_total: 299,
          metadata: { anonId, totalCredits: '2', currency: 'USD', email: 'buyer@example.test' } } } });
      const req = new PassThrough() as unknown as VercelRequest;
      req.method = 'POST'; req.headers = { 'stripe-signature': stripe!.webhooks.generateTestHeaderString({ payload, secret: 'whsec_local_test_only' }) };
      let status = 200;
      const res = { status: (value: number) => { status = value; return res; }, json: () => res } as unknown as VercelResponse;
      const promise = webhookHandler(req, res);
      (req as unknown as PassThrough).end(payload);
      await promise;
      return status;
    }
    assert.equal(await webhook('checkout.session.completed', 'unpaid'), 200);
    assert.equal((await db.query('select * from credits where anon_id = $1', [anonId])).rows.length, 0);
    assert.equal(await webhook('checkout.session.async_payment_succeeded', 'paid'), 200);
    assert.equal(await balance(anonId), 2);
    assert.equal(await webhook('checkout.session.async_payment_succeeded', 'paid'), 200);
    assert.equal(await balance(anonId), 2);
  });
});
