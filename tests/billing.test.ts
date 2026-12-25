import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { randomUUID } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';
import { calculateAmountAndCredits, imageCountForCredits, currencyForLanguage } from '../shared/economy';
import { verifyFunnelReport } from './helpers/funnel-report';
import { prepareChatMessages } from '../shared/chatMessages';

test('pack prices and photo quantities agree; malformed quantities are rejected', () => {
  assert.deepEqual(calculateAmountAndCredits(1, 'USD'), { amount: 299, credits: 2 });
  assert.deepEqual(calculateAmountAndCredits(3, 'USD'), { amount: 599, credits: 4 });
  assert.deepEqual(calculateAmountAndCredits(1, 'RMB'), { amount: 990, credits: 1 });
  assert.equal(imageCountForCredits(0.45), 3);
  assert.equal(imageCountForCredits(2), 13);
  for (const language of ['zh', 'zh-CN', 'zh_TW']) assert.equal(currencyForLanguage(language), 'RMB');
  for (const language of ['en-US', 'ja-JP', 'es-ES']) assert.equal(currencyForLanguage(language), 'USD');
  for (const value of [0, -1, 1.5, NaN, Infinity, 21]) assert.throws(() => calculateAmountAndCredits(value, 'USD'));
});

test('story history cannot become an assistant response prefix', () => {
  const original = [{ role: 'system' as const, content: 'Return JSON' }, { role: 'assistant' as const, content: 'History' }];
  const prepared = prepareChatMessages(original);
  assert.equal(prepared.at(-1)?.role, 'user');
  assert.equal(original.length, 2);
  assert.equal(prepareChatMessages(prepared), prepared);
});

test('real PostgreSQL billing transactions', async t => {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create table credits(id bigserial primary key, anon_id text not null, email text, credits numeric not null, currency text not null, amount integer not null, stripe_session text not null);
    create table credits_shadow(like credits including all);
    create table purchases(id bigserial primary key, anon_id text, email text, credits numeric, currency text, amount integer, stripe_session text);
    create table purchases_shadow(like purchases including all);
    create table subscribers(email text primary key);
    create table game_sessions(id bigserial primary key, anon_id text, requirements text);
    create table game_events(id bigserial primary key, anon_id text, payload jsonb);
    create table email_verifications(id bigserial primary key, email text, code text);
    grant select on subscribers, email_verifications, game_sessions, game_events to public;
  `);
  await db.exec(fs.readFileSync(new URL('../scripts/migrations/20261101-generation-billing.sql', import.meta.url), 'utf8'));
  const balance = async (owner: string, table = 'credits') => {
    const result = await db.query<{ balance: string }>(`select coalesce(sum(credits), 0)::text as balance from ${table} where anon_id = $1`, [owner]);
    return Number(result.rows[0].balance);
  };
  const seed = (owner: string, credits: number, table = 'credits', email = 'owner@example.com') => db.query(`insert into ${table}(anon_id,email,credits,currency,amount,stripe_session) values($1,$2,$3,'USD',299,$4)`, [owner, email, credits, randomUUID()]);
  const reserve = async (owner: string, id = randomUUID(), cost = 0.15, hash = 'image', table = 'credits', type = 'anon_id') => {
    const result = await db.query<{ result: { status: string; result?: unknown } }>('select babysim_reserve_generation($1,$2,$3,$4,$5,$6) as result', [table, type, owner, id, hash, cost]);
    return result.rows[0].result;
  };
  const finish = (id: string, success: boolean, result: unknown = null, table = 'credits') => db.query('select babysim_finish_generation($1,$2,$3,$4)', [table, id, success, JSON.stringify(result)]);

  await t.test('insufficient funds never reserve or create a job', async () => {
    await seed('poor', 0.1);
    const id = randomUUID();
    assert.equal((await reserve('poor', id)).status, 'no_credits');
    assert.equal(await balance('poor'), 0.1);
    assert.equal((await db.query('select * from generation_jobs where request_id = $1', [id])).rows.length, 0);
  });
  await t.test('duplicate requests spend once, replay success, and reject changed payload or wallet', async () => {
    await seed('payer', 1);
    const id = randomUUID();
    assert.equal((await reserve('payer', id)).status, 'reserved');
    assert.equal((await reserve('payer', id)).status, 'pending');
    assert.equal(await balance('payer'), 0.85);
    assert.equal((await reserve('payer', id, 0.15, 'different')).status, 'conflict');
    assert.equal((await reserve('another', id)).status, 'conflict');
    await finish(id, true, { imageUrl: 'https://example.com/image.png' });
    assert.deepEqual(await reserve('payer', id), { status: 'succeeded', result: { imageUrl: 'https://example.com/image.png' } });
    await finish(id, false);
    assert.equal(await balance('payer'), 0.85);
  });
  await t.test('legacy floating-point dust cannot block the last paid photo, while real shortfalls stay unpaid', async () => {
    await seed('legacy-float', 0.14999999999999994); await seed('real-shortfall', 0.149);
    const id = randomUUID();
    assert.equal((await reserve('legacy-float', id)).status, 'reserved');
    assert.equal(await balance('legacy-float'), 0);
    await finish(id, false); assert.equal(await balance('legacy-float'), 0.15);
    assert.equal((await reserve('real-shortfall')).status, 'no_credits');
    assert.equal(await balance('real-shortfall'), 0.149);
  });
  await t.test('failure refunds once across multiple historical wallet rows', async () => {
    await seed('split', 0.1); await seed('split', 0.1);
    const id = randomUUID();
    await reserve('split', id);
    assert.equal(await balance('split'), 0.05);
    await finish(id, false); await finish(id, false);
    assert.equal(await balance('split'), 0.2);
    assert.equal((await reserve('split', id)).status, 'failed');
  });
  await t.test('concurrent requests cannot overdraw a wallet', async () => {
    await seed('last-photo', 0.15);
    const results = await Promise.all([reserve('last-photo'), reserve('last-photo')]);
    assert.deepEqual(results.map(r => r.status).sort(), ['no_credits', 'reserved']);
    assert.equal(await balance('last-photo'), 0);
  });
  await t.test('verified email spending and refund are scoped to matching rows', async () => {
    await seed('email-one', 0.1, 'credits', 'recover@example.com');
    await seed('email-two', 0.2, 'credits', 'recover@example.com');
    const id = randomUUID();
    assert.equal((await reserve('recover@example.com', id, 0.15, 'image', 'credits', 'email')).status, 'reserved');
    assert.equal(await balance('email-one') + await balance('email-two'), 0.15);
    await finish(id, false);
    assert.ok(Math.abs(await balance('email-one') + await balance('email-two') - 0.3) < 1e-9);
  });
  await t.test('production and shadow ledgers are isolated', async () => {
    await seed('shadow-user', 1, 'credits_shadow');
    const id = randomUUID();
    await reserve('shadow-user', id, 0.15, 'image', 'credits_shadow');
    assert.equal(await balance('shadow-user', 'credits_shadow'), 0.85);
    assert.equal(await balance('shadow-user'), 0);
    await assert.rejects(reserve('shadow-user', randomUUID(), 0.15, 'image', 'purchases'));
  });
  await t.test('Stripe duplicate delivery credits a paid session exactly once', async () => {
    const session = randomUUID();
    const apply = () => db.query<{ applied: boolean }>(`select babysim_apply_purchase('credits','purchases',$1,'buyer','buyer@example.com',2,'USD',299) as applied`, [session]);
    const results = await Promise.all([apply(), apply()]);
    assert.equal(results.filter(r => r.rows[0].applied).length, 1);
    assert.equal(await balance('buyer'), 2);
    assert.equal((await db.query('select * from purchases where stripe_session = $1', [session])).rows.length, 1);
  });
  await t.test('a partially fulfilled legacy checkout repairs its audit without another credit grant', async () => {
    const session = randomUUID();
    await db.query("insert into credits(anon_id,email,credits,currency,amount,stripe_session) values('legacy-buyer','buyer@example.com',1.85,'USD',299,$1)", [session]);
    const apply = () => db.query<{ applied: boolean }>("select babysim_apply_purchase('credits','purchases',$1,'legacy-buyer','buyer@example.com',2,'USD',299) as applied", [session]);
    assert.equal((await apply()).rows[0].applied, false);
    assert.equal((await apply()).rows[0].applied, false);
    assert.equal(await balance('legacy-buyer'), 1.85);
    assert.equal((await db.query('select * from purchases where stripe_session = $1', [session])).rows.length, 1);
  });
  await t.test('a changed receipt email cannot credit the previous email’s wallet', async () => {
    await seed('changed-email', 1, 'credits', 'first@example.com');
    await db.query(`select babysim_apply_purchase('credits','purchases',$1,'changed-email','second@example.com',2,'USD',299)`, [randomUUID()]);
    const rows = (await db.query<{ email: string; credits: string }>(`select email, credits::text from credits where anon_id = 'changed-email' order by email`)).rows;
    assert.deepEqual(rows, [{ email: 'first@example.com', credits: '1' }, { email: 'second@example.com', credits: '2' }]);
    assert.equal(await balance('changed-email'), 3);
  });
  await t.test('purchase audit failure rolls back the balance increase', async () => {
    await db.exec(`alter table purchases add constraint reject_bad_buyer check (anon_id <> 'bad-buyer')`);
    await assert.rejects(db.query(`select babysim_apply_purchase('credits','purchases',$1,'bad-buyer',null,2,'USD',299)`, [randomUUID()]));
    assert.equal(await balance('bad-buyer'), 0);
  });
  await t.test('wallet reads refund abandoned reservations once, preserving active and other-owner jobs', async () => {
    await seed('abandoned', 1); await seed('active-owner', 1);
    const stale = randomUUID(), active = randomUUID(), other = randomUUID();
    await reserve('abandoned', stale); await reserve('abandoned', active); await reserve('active-owner', other);
    await db.query("update generation_jobs set created_at = now() - interval '11 minutes' where request_id = any($1::uuid[])", [[stale, other]]);
    const read = () => db.query<{ balance: string }>("select babysim_wallet_balance('credits','anon_id','abandoned') as balance");
    assert.equal(Number((await read()).rows[0].balance), 0.85);
    assert.equal(Number((await read()).rows[0].balance), 0.85);
    assert.equal((await reserve('abandoned', stale)).status, 'failed');
    assert.equal((await reserve('abandoned', active)).status, 'pending');
    assert.equal(await balance('active-owner'), 0.85);
    await finish(stale, true, { imageUrl: 'late-result' });
    assert.equal(await balance('abandoned'), 0.85);
  });
  await t.test('a new reservation can spend a refunded abandoned balance atomically', async () => {
    await seed('retry-after-crash', 0.15);
    const old = randomUUID(); await reserve('retry-after-crash', old);
    await db.query("update generation_jobs set created_at = now() - interval '11 minutes' where request_id = $1", [old]);
    assert.equal((await reserve('retry-after-crash')).status, 'reserved');
    assert.equal(await balance('retry-after-crash'), 0);
  });
  await t.test('the operational report is read-only, deduplicates sessions and separates currencies', async () => verifyFunnelReport(db));
  await t.test('public roles cannot call the billing functions or read the ledger', async () => {
    await db.exec('set role anon');
    await assert.rejects(db.query('select * from generation_jobs'));
    await assert.rejects(db.query('select * from subscribers'));
    await assert.rejects(db.query('select * from email_verifications'));
    await assert.rejects(db.query('select * from game_sessions'));
    await assert.rejects(db.query('select * from game_events'));
    await assert.rejects(reserve('payer'));
    await assert.rejects(db.query(`select babysim_wallet_balance('credits','anon_id','payer')`));
    await db.exec('reset role');
  });
});
