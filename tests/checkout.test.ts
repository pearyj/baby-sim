import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { randomUUID } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';
import type { VercelRequest, VercelResponse } from '@vercel/node';
import './helpers/api-env';
import statusHandler from '../api/checkout-status';
import createHandler from '../api/create-checkout-session';
import { checkoutPurchase } from '../api/checkoutFulfillment';
import { stripe } from '../api/paymentShared';
import { supabaseAdmin } from '../api/supabaseAdmin';

test('checkout confirmation and fulfillment', async t => {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec(`create role anon; create role authenticated; create role service_role;
    create table credits(id uuid primary key default gen_random_uuid(), anon_id text, email text, credits numeric, currency text, amount integer, stripe_session text);
    create table purchases(id bigserial primary key, anon_id text, email text, credits numeric, currency text, amount integer, stripe_session text);`);
  await db.exec(fs.readFileSync(new URL('../scripts/migrations/20261101-generation-billing.sql', import.meta.url), 'utf8'));
  const oldRpc = supabaseAdmin.rpc, oldFrom = supabaseAdmin.from;
  const oldRetrieve = stripe!.checkout.sessions.retrieve, oldCreate = stripe!.checkout.sessions.create;
  t.after(() => { supabaseAdmin.rpc = oldRpc; supabaseAdmin.from = oldFrom; stripe!.checkout.sessions.retrieve = oldRetrieve; stripe!.checkout.sessions.create = oldCreate; });
  let databaseFails = false;
  const events: Record<string, unknown>[] = [];
  supabaseAdmin.rpc = (async (name: string, args: Record<string, unknown>) => {
    if (databaseFails) return { data: null, error: { code: 'unavailable' } };
    try {
      const entries = Object.entries(args);
      const placeholders = entries.map(([key], index) => `${key} => $${index + 1}`).join(',');
      const { rows } = await db.query<{ result: unknown }>(`select ${name}(${placeholders}) as result`, entries.map(([, value]) => typeof value === 'object' && value !== null ? JSON.stringify(value) : value));
      return { data: rows[0].result, error: null };
    } catch { return { data: null, error: { code: 'database_error' } }; }
  }) as typeof supabaseAdmin.rpc;
  supabaseAdmin.from = ((table: string) => {
    if (table === 'game_events') return { insert: async (event: Record<string, unknown>) => { events.push(event); return { error: null }; } };
    const chain = { eq: () => chain, order: () => chain, limit: async () => ({ data: [{ id: 'game-session' }], error: null }) };
    return { select: () => chain, update: () => ({ eq: async () => ({ error: null }) }) };
  }) as typeof supabaseAdmin.from;
  const owner = `anon_${randomUUID()}`;
  const sessionId = `cs_test_${randomUUID()}`;
  let session = { id: sessionId, mode: 'payment', status: 'complete', payment_status: 'paid', currency: 'usd', amount_total: 299,
    metadata: { app: 'babysim', anonId: owner, email: 'Owner@Example.test', totalCredits: '2', currency: 'USD', donatedUnits: '1', kidId: 'child-one' } };
  stripe!.checkout.sessions.retrieve = (async (id: string) => {
    if (id !== sessionId) throw Object.assign(new Error('missing'), { code: 'resource_missing' });
    return session;
  }) as typeof stripe.checkout.sessions.retrieve;
  const created: { config: Record<string, unknown>; options: { idempotencyKey: string } }[] = [];
  stripe!.checkout.sessions.create = (async (config: Record<string, unknown>, options: { idempotencyKey: string }) => {
    created.push({ config, options }); return { id: sessionId, url: 'https://checkout.stripe.com/test', client_secret: null };
  }) as typeof stripe.checkout.sessions.create;
  const call = async (handler: typeof statusHandler, body: Record<string, unknown>, method = 'POST', origin = 'https://www.babysim.fun') => {
    let status = 200, payload: Record<string, unknown> = {};
    const req = { method, body, query: {}, headers: { origin, 'x-forwarded-for': randomUUID() }, socket: {} } as VercelRequest;
    const res = { setHeader: () => {}, status: (value: number) => { status = value; return res; },
      json: (value: Record<string, unknown>) => { payload = value; return res; }, end: () => {} } as unknown as VercelResponse;
    await handler(req, res); return { status, payload };
  };

  await t.test('confirmation recovers a paid purchase before its webhook, once', async () => {
    const body = { sessionId, anonId: owner };
    const first = await call(statusHandler, body), second = await call(statusHandler, body);
    assert.equal(first.payload.status, 'paid'); assert.equal(first.payload.remainingCredits, 2);
    assert.equal(second.payload.remainingCredits, 2);
    assert.equal((await db.query('select * from purchases')).rows.length, 1);
    assert.equal(events.length, 1);
    assert.equal((events[0].payload as Record<string, unknown>).trusted, true);
  });
  await t.test('another browser cannot confirm or learn this purchase', async () => {
    const result = await call(statusHandler, { sessionId, anonId: `anon_${randomUUID()}` });
    assert.equal(result.status, 404);
    assert.equal(result.payload.remainingCredits, undefined);
  });
  await t.test('open, expired, and processing checkouts never report success', async () => {
    for (const [stripeStatus, expected] of [['open', 'open'], ['expired', 'expired'], ['complete', 'processing']]) {
      session = { ...session, status: stripeStatus, payment_status: 'unpaid' };
      const result = await call(statusHandler, { sessionId, anonId: owner, payment_status: 'paid' });
      assert.equal(result.payload.status, expected); assert.equal(result.payload.remainingCredits, undefined);
    }
    session = { ...session, status: 'complete', payment_status: 'paid' };
  });
  await t.test('database outages leave the confirmation pending rather than inventing credits', async () => {
    databaseFails = true;
    const result = await call(statusHandler, { sessionId, anonId: owner });
    assert.equal(result.status, 503); assert.equal(result.payload.status, undefined);
    databaseFails = false;
  });
  await t.test('mismatched payment totals and missing checkouts are rejected', async () => {
    session = { ...session, amount_total: 1 };
    assert.equal((await call(statusHandler, { sessionId, anonId: owner })).status, 400);
    session = { ...session, amount_total: 299 };
    assert.equal((await call(statusHandler, { sessionId: `cs_test_${randomUUID()}`, anonId: owner })).status, 404);
  });
  await t.test('mixed-case historical email balances and UUID IDs can reserve and refund', async () => {
    await db.query(`update credits set email = ' Owner@Example.test ' where anon_id = $1`, [owner]);
    const reserveId = randomUUID();
    await db.query(`select babysim_reserve_generation('credits','email','owner@example.test',$1,'portrait',0.15)`, [reserveId]);
    const balance = async () => Number((await db.query<{ balance: string }>(`select babysim_wallet_balance('credits','email','owner@example.test')::text as balance`)).rows[0].balance);
    assert.equal(await balance(), 1.85);
    await db.query(`select babysim_finish_generation('credits',$1,false,null)`, [reserveId]);
    assert.equal(await balance(), 2);
  });
  await t.test('creating checkout uses canonical prices and a stable retry key', async () => {
    const request = { anonId: owner, email: ' Owner@Example.test ', lang: 'en', donatedUnits: 1, kidId: 'child-one', requestId: randomUUID(), totalCredits: 999, amount: 1 };
    assert.equal((await call(createHandler, request)).status, 200);
    assert.equal((await call(createHandler, request)).status, 200);
    assert.equal(created[0].options.idempotencyKey, created[1].options.idempotencyKey);
    assert.equal((created[0].config.metadata as Record<string, unknown>).totalCredits, '2');
    assert.equal((created[0].config.metadata as Record<string, unknown>).kidId, 'child-one');
    assert.equal(created[0].config.customer_email, 'owner@example.test');
    const item = (created[0].config.line_items as { price_data: { unit_amount: number } }[])[0];
    assert.equal(item.price_data.unit_amount, 299);
  });
  await t.test('paying needs no email, and a mistyped one is still rejected', async () => {
    const request = { anonId: owner, lang: 'en', donatedUnits: 1 };
    assert.equal((await call(createHandler, request)).status, 200);
    assert.equal(created.at(-1)!.config.customer_email, undefined);
    assert.equal((created.at(-1)!.config.metadata as Record<string, unknown>).email, '');
    assert.equal((await call(createHandler, { ...request, email: '' })).status, 200);
    assert.equal((await call(createHandler, { ...request, email: 'not-an-email' })).status, 400);
  });
  await t.test('the email typed into Stripe is stored for recovery, never replacing one we already had', async () => {
    const base = { ...session, status: 'complete', payment_status: 'paid', amount_total: 299 };
    const metadata = { ...base.metadata, email: '' };
    const stripeSession = (value: unknown) => value as Parameters<typeof checkoutPurchase>[0];
    assert.equal(checkoutPurchase(stripeSession({ ...base, metadata, customer_details: { email: ' Buyer@Example.test ' } }))!.email, 'buyer@example.test');
    assert.equal(checkoutPurchase(stripeSession({ ...base, metadata, customer_details: null }))!.email, null);
    assert.equal(checkoutPurchase(stripeSession({ ...base, customer_details: { email: 'other@example.test' } }))!.email, 'owner@example.test');
  });
  await t.test('invalid input cannot call Stripe and untrusted origins cannot set a redirect', async () => {
    const before = created.length;
    assert.equal((await call(createHandler, { anonId: owner, email: 'owner@example.test', lang: {}, donatedUnits: 1 })).status, 400);
    assert.equal(created.length, before);
    await call(createHandler, { anonId: owner, email: 'owner@example.test', lang: 'en', donatedUnits: 1 }, 'POST', 'https://attacker.example');
    assert.equal(created.at(-1)!.config.success_url, 'https://www.babysim.fun/payment/success?session_id={CHECKOUT_SESSION_ID}');
    assert.equal((await call(createHandler, {}, 'OPTIONS')).status, 200);
  });
});
