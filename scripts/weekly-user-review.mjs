#!/usr/bin/env node
// Weekly user review: pulls game_sessions + game_events data from Supabase (production)
// and prints basic metrics + customization trends.

import { createClient } from '@supabase/supabase-js';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(__dirname, '..');

// Load env from .env.local (preferred) or .env
function loadEnv(file) {
  const p = path.join(projectRoot, file);
  if (!fs.existsSync(p)) return;
  const lines = fs.readFileSync(p, 'utf8').split('\n');
  for (const line of lines) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/i);
    if (!m) continue;
    let [, k, v] = m;
    // Strip trailing inline comments (# ...) unless the value is quoted.
    if (!/^['"]/.test(v)) v = v.replace(/\s+#.*$/, '');
    v = v.trim().replace(/^['"]|['"]$/g, '');
    if (!process.env[k]) process.env[k] = v;
  }
}
// Prefer .env.production / .env.development which hold the real service-role key.
// .env.local may contain a truncated/placeholder key.
loadEnv('.env.production');
loadEnv('.env.development');
loadEnv('.env.local');
loadEnv('.env');

const url = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !key) {
  console.error('Missing SUPABASE_URL / SUPABASE_SERVICE_KEY');
  process.exit(1);
}
const sb = createClient(url, key, { auth: { persistSession: false } });

const TABLE_SESSIONS = 'game_sessions';
const TABLE_EVENTS = 'game_events';

const now = new Date();
const since = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
const sinceIso = since.toISOString();

async function fetchAll(table, select, gteCol, extra = q => q) {
  const pageSize = 1000;
  let out = [];
  let from = 0;
  while (true) {
    let q = sb.from(table).select(select).gte(gteCol, sinceIso).order(gteCol, { ascending: true }).range(from, from + pageSize - 1);
    q = extra(q);
    const { data, error } = await q;
    if (error) throw error;
    out = out.concat(data);
    if (!data || data.length < pageSize) break;
    from += pageSize;
  }
  return out;
}

async function main() {
  console.log(`=== Weekly review: ${sinceIso}  →  ${now.toISOString()} ===\n`);

  const sessions = await fetchAll(
    TABLE_SESSIONS,
    'id, anon_id, kid_id, initial_style, initial_custom_instruction, meta, started_at, checkout_initiated, checkout_completed, image_generated',
    'started_at'
  );
  console.log(`Fetched ${sessions.length} sessions started since ${sinceIso}`);

  // Events started in window (by occurred_at). We need events tied to these sessions, so fetch events in window.
  const events = await fetchAll(
    TABLE_EVENTS,
    'session_id, anon_id, kid_id, type, payload, occurred_at, age, option_id, custom_instruction',
    'occurred_at'
  );
  console.log(`Fetched ${events.length} events since ${sinceIso}\n`);

  // --- BASIC METRICS ---
  const totalSessions = sessions.length;
  const customizedSessions = sessions.filter(s => {
    const c = s.initial_custom_instruction;
    if (c == null) return false;
    if (typeof c === 'string') return c.trim().length > 0;
    if (typeof c === 'object') return Object.keys(c).length > 0 && JSON.stringify(c) !== '""';
    return true;
  });

  // Completed = session has a choice event at age ≥ 17 (the last playable age), OR
  // checkout_completed / image_generated flags (final summary flows).
  const sessionsById = new Map(sessions.map(s => [s.id, s]));
  const maxAgeByKid = new Map(); // kid_id -> max age seen in events
  for (const ev of events) {
    if (typeof ev.age !== 'number') continue;
    const prev = maxAgeByKid.get(ev.kid_id) || 0;
    if (ev.age > prev) maxAgeByKid.set(ev.kid_id, ev.age);
  }
  const completedSessionIds = new Set();
  for (const s of sessions) {
    const maxAge = maxAgeByKid.get(s.kid_id) || 0;
    if (maxAge >= 17 || s.checkout_completed || s.image_generated) completedSessionIds.add(s.id);
  }
  // Age-reach distribution across sessions
  const ageBuckets = { '0 (no choices)': 0, '1-4': 0, '5-9': 0, '10-13': 0, '14-16': 0, '17+': 0 };
  for (const s of sessions) {
    const a = maxAgeByKid.get(s.kid_id) || 0;
    if (a === 0) ageBuckets['0 (no choices)']++;
    else if (a <= 4) ageBuckets['1-4']++;
    else if (a <= 9) ageBuckets['5-9']++;
    else if (a <= 13) ageBuckets['10-13']++;
    else if (a <= 16) ageBuckets['14-16']++;
    else ageBuckets['17+']++;
  }

  console.log('--- Basic metrics (last 7 days) ---');
  console.log(`New plays (sessions started):        ${totalSessions}`);
  console.log(`New customized plays:                ${customizedSessions.length}  (${pct(customizedSessions.length, totalSessions)})`);
  console.log(`New completed gameplays (age≥18 or checkout/image flag): ${completedSessionIds.size}  (${pct(completedSessionIds.size, totalSessions)})`);
  console.log('');

  // Additional helpful signals
  const uniqueAnonIds = new Set(sessions.map(s => s.anon_id));
  const checkoutInitiated = sessions.filter(s => s.checkout_initiated).length;
  const checkoutCompleted = sessions.filter(s => s.checkout_completed).length;
  const imageGenerated = sessions.filter(s => s.image_generated).length;
  console.log('--- Engagement signals ---');
  console.log(`Unique anon users (from new sessions):  ${uniqueAnonIds.size}`);
  console.log(`Sessions with checkout_initiated flag:  ${checkoutInitiated}`);
  console.log(`Sessions with checkout_completed flag:  ${checkoutCompleted}`);
  console.log(`Sessions with image_generated flag:     ${imageGenerated}`);
  console.log('');

  console.log('--- Max age reached (per new session) ---');
  for (const [bucket, n] of Object.entries(ageBuckets)) {
    console.log(`  ${bucket.padEnd(16)} ${n}  (${pct(n, totalSessions)})`);
  }
  console.log('');

  // --- LANGUAGE BREAKDOWN ---
  const langCounts = new Map();
  for (const s of sessions) {
    const lang = (s.meta && typeof s.meta === 'object' && s.meta.lang) ? String(s.meta.lang) : 'unknown';
    langCounts.set(lang, (langCounts.get(lang) || 0) + 1);
  }
  console.log('--- Language breakdown (new plays) ---');
  const langRows = [...langCounts.entries()].sort((a, b) => b[1] - a[1]);
  for (const [lang, n] of langRows) console.log(`  ${lang.padEnd(10)} ${n}  (${pct(n, totalSessions)})`);
  console.log('');

  // Completed by language
  console.log('--- Completed plays by language ---');
  const langCompleted = new Map();
  for (const id of completedSessionIds) {
    const s = sessionsById.get(id);
    if (!s) continue;
    const lang = (s.meta && typeof s.meta === 'object' && s.meta.lang) ? String(s.meta.lang) : 'unknown';
    langCompleted.set(lang, (langCompleted.get(lang) || 0) + 1);
  }
  for (const [lang, total] of langRows) {
    const c = langCompleted.get(lang) || 0;
    console.log(`  ${lang.padEnd(10)} completed ${c}/${total}  (${pct(c, total)})`);
  }
  console.log('');

  // --- STYLE BREAKDOWN ---
  const styleCounts = new Map();
  for (const s of sessions) {
    const st = s.initial_style || 'unknown';
    styleCounts.set(st, (styleCounts.get(st) || 0) + 1);
  }
  console.log('--- Initial style breakdown (new plays) ---');
  for (const [st, n] of [...styleCounts.entries()].sort((a, b) => b[1] - a[1])) {
    console.log(`  ${String(st).padEnd(14)} ${n}  (${pct(n, totalSessions)})`);
  }
  console.log('');

  // Style × language
  console.log('--- Style × language ---');
  const styleLang = new Map();
  for (const s of sessions) {
    const st = s.initial_style || 'unknown';
    const lang = (s.meta && typeof s.meta === 'object' && s.meta.lang) ? String(s.meta.lang) : 'unknown';
    const k = `${st}|${lang}`;
    styleLang.set(k, (styleLang.get(k) || 0) + 1);
  }
  const slRows = [...styleLang.entries()].map(([k, n]) => {
    const [st, lang] = k.split('|');
    return { st, lang, n };
  }).sort((a, b) => b.n - a.n);
  for (const r of slRows) console.log(`  ${r.st.padEnd(14)} ${r.lang.padEnd(10)} ${r.n}`);
  console.log('');

  // --- CUSTOMIZATIONS: DUMP + TREND HINTS ---
  console.log('--- Customized plays (initial_custom_instruction) ---');
  console.log(`Total customized: ${customizedSessions.length}\n`);

  const customizations = customizedSessions.map(s => {
    const c = s.initial_custom_instruction;
    const text = typeof c === 'string' ? c : JSON.stringify(c);
    const lang = (s.meta && typeof s.meta === 'object' && s.meta.lang) ? String(s.meta.lang) : 'unknown';
    return { id: s.id, lang, style: s.initial_style, text };
  });

  // Print each customization (truncate very long ones)
  customizations.forEach((c, i) => {
    const t = (c.text || '').replace(/\s+/g, ' ').slice(0, 400);
    console.log(`[${i + 1}] lang=${c.lang} style=${c.style}`);
    console.log(`    ${t}`);
  });
  console.log('');

  // Simple keyword trend analysis
  const blob = customizations.map(c => (c.text || '').toLowerCase()).join('\n');
  const keywordGroups = {
    'gender/identity': ['girl', 'boy', 'daughter', 'son', 'female', 'male', '女', '男', '女孩', '男孩', '女儿', '儿子', 'gay', 'lgbt', 'queer', 'trans'],
    'wealth/status': ['rich', 'wealthy', 'poor', 'millionaire', 'billionaire', 'royal', 'prince', 'princess', '富', '穷', '有钱', '富豪', '贫困'],
    'academic/career': ['doctor', 'engineer', 'scientist', 'harvard', 'mit', 'phd', 'artist', 'musician', 'athlete', 'genius', 'prodigy', '医生', '工程师', '科学家', '学霸', '艺术家', '运动员', '天才', '清华', '北大'],
    'location/culture': ['china', 'chinese', 'america', 'american', 'usa', 'japan', 'korea', 'india', 'europe', 'uk', 'british', 'africa', '中国', '美国', '日本', '韩国', '北京', '上海', '广州', '深圳', '农村', '城市'],
    'family structure': ['single', 'single mom', 'single dad', 'single parent', 'adopted', 'orphan', 'twin', 'sibling', 'divorce', '单亲', '离异', '孤儿', '双胞胎', '收养'],
    'special needs / disability': ['autism', 'autistic', 'adhd', 'disabled', 'disability', 'blind', 'deaf', '自闭', '残疾', '盲', '聋', '多动症'],
    'magic/fantasy': ['magic', 'wizard', 'witch', 'dragon', 'superhero', 'vampire', '魔法', '巫师', '超能力', '龙'],
    'historical / era': ['medieval', 'victorian', '19th', '1800s', '1900s', 'ancient', '古代', '唐朝', '宋朝', '民国', '清朝'],
    'struggles': ['poor', 'hardship', 'abuse', 'trauma', 'sick', 'cancer', 'illness', 'orphan', '贫困', '虐待', '创伤', '生病'],
    'religion/values': ['christian', 'muslim', 'jewish', 'buddhist', 'religious', '基督', '佛', '穆斯林', '宗教'],
  };

  console.log('--- Keyword themes in customizations ---');
  const totalCust = customizations.length || 1;
  const themeHits = [];
  for (const [theme, kws] of Object.entries(keywordGroups)) {
    let hits = 0;
    const matched = [];
    for (const c of customizations) {
      const t = (c.text || '').toLowerCase();
      if (kws.some(k => t.includes(k))) {
        hits++;
        matched.push(`${c.lang}:${c.text.slice(0, 80).replace(/\s+/g, ' ')}`);
      }
    }
    themeHits.push({ theme, hits, matched });
  }
  themeHits.sort((a, b) => b.hits - a.hits);
  for (const h of themeHits) {
    console.log(`  ${h.theme.padEnd(26)} ${h.hits}  (${pct(h.hits, totalCust)})`);
  }
  console.log('');

  // Top theme examples
  console.log('--- Examples per theme (top 3 themes) ---');
  for (const h of themeHits.slice(0, 3)) {
    console.log(`\n[${h.theme}]`);
    h.matched.slice(0, 5).forEach(m => console.log(`  - ${m}`));
  }
  console.log('\n=== Done ===');
}

function pct(a, b) {
  if (!b) return '0%';
  return `${((a / b) * 100).toFixed(1)}%`;
}

main().catch(e => {
  console.error('FATAL', e);
  process.exit(1);
});
