import test from 'node:test';
import assert from 'node:assert/strict';
import type { VercelRequest, VercelResponse } from '@vercel/node';
import './helpers/api-env';
import handler from '../api/health-models';
import { supabaseAdmin } from '../api/supabaseAdmin';
import { failureReason } from '../src/utils/failureReason';

test('daily model health check', async t => {
  const oldFetch = globalThis.fetch, oldFrom = supabaseAdmin.from, oldError = console.error;
  t.after(() => { globalThis.fetch = oldFetch; supabaseAdmin.from = oldFrom; console.error = oldError;
    delete process.env.CRON_SECRET; delete process.env.ALERT_EMAIL; delete process.env.RESEND_API_KEY; });
  console.error = () => {};
  let closed: string[] = [], games = 100, choices = 50;
  const emails: { to: string; text: string }[] = [], imageSizes: string[] = [];
  globalThis.fetch = (async (input: string, init: { body: string }) => {
    const body = JSON.parse(init.body);
    if (input.includes('resend.com')) { emails.push(body); return Response.json({ id: 'email' }); }
    if (closed.includes(body.model)) return Response.json({ error: { code: 'InvalidEndpoint.ClosedEndpoint' } }, { status: 400 });
    if (input.endsWith('/images/generations')) { imageSizes.push(body.size); return Response.json({ error: { code: 'InvalidParameter' } }, { status: 400 }); }
    return Response.json({ choices: [{ message: { content: 'OK' } }] });
  }) as unknown as typeof fetch;
  supabaseAdmin.from = ((table: string) => {
    const chain = { select: () => chain, eq: () => chain, gte: async () => ({ count: table === 'game_events' ? choices : games, error: null }) };
    return chain;
  }) as unknown as typeof supabaseAdmin.from;
  const call = async (authorization?: string) => {
    let status = 200, payload: { ok?: boolean; alerted?: boolean; checks?: { name: string; ok: boolean }[] } = {};
    const res = { setHeader: () => {}, status: (value: number) => { status = value; return res; }, json: (value: typeof payload) => { payload = value; return res; } };
    await handler({ method: 'GET', headers: { authorization } } as unknown as VercelRequest, res as unknown as VercelResponse);
    return { status, payload };
  };
  await t.test('cannot be triggered without the cron secret', async () => {
    assert.equal((await call('Bearer anything')).status, 503);
    process.env.CRON_SECRET = 'cron-test';
    assert.equal((await call()).status, 401);
    assert.equal((await call('Bearer cron-tesT')).status, 401);
  });
  Object.assign(process.env, { ALERT_EMAIL: 'owner@example.test', RESEND_API_KEY: 'test' });
  await t.test('healthy models send no alert and never request a real image', async () => {
    const result = await call('Bearer cron-test');
    assert.equal(result.status, 200); assert.equal(result.payload.checks!.length, 5);
    assert.equal(emails.length, 0); assert.deepEqual(imageSizes, ['1x1']);
  });
  await t.test('closed story and photo models are named in the alert', async () => {
    closed = ['doubao-seed-character-260628', 'doubao-seedream-5-0-flash-260915'];
    const result = await call('Bearer cron-test');
    assert.equal(result.status, 503); assert.equal(result.payload.alerted, true);
    assert.equal(emails[0].to, 'owner@example.test');
    for (const model of closed) assert.ok(emails[0].text.includes(model));
    closed = [];
  });
  await t.test('games without a single choice raise the alert even when models answer', async () => {
    choices = 0;
    assert.equal((await call('Bearer cron-test')).status, 503);
    games = 5; // Too little traffic to conclude anything.
    assert.equal((await call('Bearer cron-test')).status, 200);
  });
});
test('failure events carry a coarse reason, never the raw message', () => {
  assert.equal(failureReason(new Error('API error 503: secret detail')), 'http_503');
  assert.equal(failureReason(new TypeError('Failed to fetch')), 'network');
  assert.equal(failureReason(new Error('Invalid question format received from API')), 'invalid_reply');
  assert.equal(failureReason('something about a player'), 'other');
});
