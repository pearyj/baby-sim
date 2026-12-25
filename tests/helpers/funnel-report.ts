import assert from 'node:assert/strict';
import fs from 'node:fs';
import type { PGlite } from '@electric-sql/pglite';

export async function verifyFunnelReport(db: PGlite) {
  await db.exec(`create schema operational_fixture;
    create table operational_fixture.game_sessions(anon_id text, started_at timestamptz);
    create table operational_fixture.game_events(anon_id text, kid_id text, type text, occurred_at timestamptz);
    create table operational_fixture.purchases(stripe_session text, anon_id text, currency text, amount integer, created_at timestamptz);
    create table operational_fixture.generation_jobs(wallet_table text, status text, result jsonb, cost numeric, created_at timestamptz);
    insert into operational_fixture.purchases values ('cs_one','a','USD',299,now()),('cs_one','a','USD',299,now()),('cs_two','b','RMB',990,now());
    insert into operational_fixture.generation_jobs values ('credits','succeeded','{"imageUrl":"https://example.test/portrait"}',0.15,now()),
      ('credits','succeeded','{"ok":true}',0.15,now()),('credits','failed',null,0.15,now());`);
  const sql = fs.readFileSync(new URL('../../scripts/reports/funnel.sql', import.meta.url), 'utf8').replaceAll('public.', 'operational_fixture.');
  assert.match(sql, /begin read only;/i);
  assert.match(sql, /rollback;/i);
  // Exercise the artifact in an isolated schema on the existing test engine.
  const statements = sql.replace(/^--.*$/gm, '').replace(/begin read only;/i, '').replace(/rollback;/i, '').split(';').map(value => value.trim()).filter(Boolean);
  const reports = [];
  for (const statement of statements) {
    assert.match(statement, /^(select|with)\b/i);
    reports.push(await db.query(statement));
  }
  const purchases = reports[2].rows;
  assert.deepEqual(purchases.map(row => ({ currency: row.currency, count: Number(row.paid_checkouts), gross: Number(row.gross_receipts) })), [
    { currency: 'RMB', count: 1, gross: 9.9 }, { currency: 'USD', count: 1, gross: 2.99 },
  ]);
  assert.equal(Number(reports[3].rows[0].portraits), 1);
  assert.equal(Number(reports[3].rows[0].refunded_jobs), 1);
}
