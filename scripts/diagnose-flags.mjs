#!/usr/bin/env node
// Diagnostic: compare game_events (analytics stream) vs game_sessions flags (state).

import { createClient } from '@supabase/supabase-js';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(__dirname, '..');

function loadEnv(file) {
  const p = path.join(projectRoot, file);
  if (!fs.existsSync(p)) return;
  const lines = fs.readFileSync(p, 'utf8').split('\n');
  for (const line of lines) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/i);
    if (!m) continue;
    let [, k, v] = m;
    if (!/^['"]/.test(v)) v = v.replace(/\s+#.*$/, '');
    v = v.trim().replace(/^['"]|['"]$/g, '');
    if (!process.env[k]) process.env[k] = v;
  }
}
loadEnv('.env.production');
loadEnv('.env.development');
loadEnv('.env.local');
loadEnv('.env');

const url = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !key) { console.error('missing supabase env'); process.exit(1); }
const sb = createClient(url, key, { auth: { persistSession: false } });

const sinceIso = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();

async function fetchAll(table, select, gteCol) {
  const pageSize = 1000;
  let out = [], from = 0;
  while (true) {
    const { data, error } = await sb.from(table).select(select).gte(gteCol, sinceIso).order(gteCol, { ascending: true }).range(from, from + pageSize - 1);
    if (error) throw error;
    out = out.concat(data);
    if (!data || data.length < pageSize) break;
    from += pageSize;
  }
  return out;
}

async function main() {
  console.log(`Diagnostic since ${sinceIso}\n`);

  const events = await fetchAll('game_events', 'session_id, anon_id, kid_id, type, occurred_at, payload', 'occurred_at');
  console.log(`fetched ${events.length} events (prod)`);

  let shadowEvents = [];
  try {
    shadowEvents = await fetchAll('game_events_shadow', 'session_id, anon_id, kid_id, type, occurred_at', 'occurred_at');
    console.log(`fetched ${shadowEvents.length} shadow events`);
  } catch (e) {
    console.log(`(no shadow events: ${e.message})`);
  }

  const eventTypes = new Map();
  for (const ev of events) eventTypes.set(ev.type, (eventTypes.get(ev.type) || 0) + 1);
  console.log('\n--- event type breakdown (prod table) ---');
  const rows = [...eventTypes.entries()].sort((a, b) => b[1] - a[1]);
  for (const [t, n] of rows) console.log(`  ${t.padEnd(45)} ${n}`);

  const targetTypes = ['image_generated', 'checkout_initiated', 'checkout_completed', 'paywall_shown', 'paywall_opened', 'generate_image_clicked', 'multi_age_images_generated', 'image_generation_skipped'];
  console.log('\n--- target event counts (prod) ---');
  for (const t of targetTypes) console.log(`  ${t.padEnd(45)} ${eventTypes.get(t) || 0}`);

  if (shadowEvents.length > 0) {
    const shadowTypes = new Map();
    for (const ev of shadowEvents) shadowTypes.set(ev.type, (shadowTypes.get(ev.type) || 0) + 1);
    console.log('\n--- shadow event type breakdown ---');
    for (const [t, n] of [...shadowTypes.entries()].sort((a, b) => b[1] - a[1])) console.log(`  ${t.padEnd(45)} ${n}`);
    console.log('\n--- target event counts (shadow) ---');
    for (const t of targetTypes) console.log(`  ${t.padEnd(45)} ${shadowTypes.get(t) || 0}`);
  }

  const sessions = await fetchAll('game_sessions', 'id, anon_id, kid_id, image_generated, checkout_initiated, checkout_completed, started_at, meta', 'started_at');
  console.log(`\nfetched ${sessions.length} sessions (prod)`);
  const flagCount = (col) => sessions.filter(s => s[col]).length;
  console.log(`  image_generated=true    ${flagCount('image_generated')}`);
  console.log(`  checkout_initiated=true ${flagCount('checkout_initiated')}`);
  console.log(`  checkout_completed=true ${flagCount('checkout_completed')}`);

  let shadowSessions = [];
  try {
    shadowSessions = await fetchAll('game_sessions_shadow', 'id, anon_id, kid_id, image_generated, checkout_initiated, checkout_completed', 'started_at');
    console.log(`\nfetched ${shadowSessions.length} SHADOW sessions`);
    const sflag = (col) => shadowSessions.filter(s => s[col]).length;
    console.log(`  shadow.image_generated=true    ${sflag('image_generated')}`);
    console.log(`  shadow.checkout_initiated=true ${sflag('checkout_initiated')}`);
    console.log(`  shadow.checkout_completed=true ${sflag('checkout_completed')}`);
  } catch (e) {
    console.log(`(no shadow sessions: ${e.message})`);
  }

  const imgEvents = events.filter(e => e.type === 'image_generated');
  const chkInitEvents = events.filter(e => e.type === 'checkout_initiated');
  console.log(`\n--- cross-reference ---`);
  console.log(`image_generated events fired:                    ${imgEvents.length}`);
  console.log(`checkout_initiated events fired:                 ${chkInitEvents.length}`);

  if (imgEvents.length > 0) {
    const missingFlag = imgEvents.filter(e => {
      const s = sessions.find(sess => sess.kid_id === e.kid_id && sess.anon_id === e.anon_id);
      return s && !s.image_generated;
    });
    console.log(`image_generated events with flag NOT set on prod session: ${missingFlag.length}/${imgEvents.length}`);
    if (missingFlag.length > 0) {
      console.log(`  → session-flag WRITE broken or routing to shadow`);
      console.log(`  sample kid_ids:`, missingFlag.slice(0, 3).map(e => e.kid_id));
    }
  } else {
    console.log(`  ⚠  ZERO image_generated events — client is never firing them. Root cause is client-side (button not reached or generation failing before flag write).`);
  }

  if (chkInitEvents.length > 0) {
    const missingFlag = chkInitEvents.filter(e => {
      const s = sessions.find(sess => sess.kid_id === e.kid_id && sess.anon_id === e.anon_id);
      return s && !s.checkout_initiated;
    });
    console.log(`checkout_initiated events with flag NOT set on prod session: ${missingFlag.length}/${chkInitEvents.length}`);
  } else {
    console.log(`  ⚠  ZERO checkout_initiated events — client never opens Stripe checkout.`);
  }
}

main().catch(e => { console.error('FATAL', e); process.exit(1); });
