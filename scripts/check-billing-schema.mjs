// Read-only deployment preflight. Prints schema metadata, never rows or secrets.
import fs from 'node:fs';
for (const name of [process.env.BABYSIM_ENV_FILE || '.env.production', '.env.local', '.env']) {
  if (!fs.existsSync(name)) continue;
  for (const line of fs.readFileSync(name, 'utf8').split('\n')) {
    const m = line.match(/^([A-Z_][A-Z0-9_]*)\s*=\s*(.*)$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].trim().replace(/^(['"])(.*)\1$/, '$2');
  }
}
const base = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!base || !key) throw new Error('Supabase server credentials missing');
const response = await fetch(`${base}/rest/v1/`, { headers: { apikey: key, Authorization: `Bearer ${key}`, Accept: 'application/openapi+json' }, signal: AbortSignal.timeout(15000) });
if (!response.ok) throw new Error(`Schema request failed: ${response.status}`);
const document = await response.json();
for (const name of ['credits', 'credits_shadow', 'purchases', 'purchases_shadow', 'ending_cards', 'email_verifications', 'subscribers']) {
  const definition = document.definitions?.[name];
  console.log(JSON.stringify({ table: name, available: !!definition, columns: definition ? Object.fromEntries(Object.entries(definition.properties || {}).filter(([key]) => ['id','anon_id','email','credits','currency','amount','stripe_session','image_path','share_ok'].includes(key)).map(([key, property]) => [key, { type: property.type, format: property.format }])) : {} }));
}
const functions = Object.fromEntries(['babysim_reserve_generation', 'babysim_finish_generation', 'babysim_apply_purchase', 'babysim_wallet_balance'].map(name => [name, !!document.paths?.[`/rpc/${name}`]]));
console.log(JSON.stringify({ billingMigrationPresent: Object.values(functions).every(Boolean), functions }));
if (process.argv.includes('--require-migration') && !Object.values(functions).every(Boolean)) process.exitCode = 1;
