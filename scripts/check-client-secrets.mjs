// Run after npm run build. Report names only; never echo credential values.
import fs from 'node:fs';
const assets = fs.readdirSync('dist/assets').filter(file => file.endsWith('.js'));
const bundle = assets.map(file => fs.readFileSync(`dist/assets/${file}`, 'utf8')).join('\n');
const leaked = new Set();
for (const file of ['.env', '.env.local', '.env.production', '.env.development']) {
  if (!fs.existsSync(file)) continue;
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    const match = line.match(/^([A-Z_][A-Z0-9_]*)\s*=\s*(.*)$/);
    if (!match || !/OPENAI_API_KEY|DEEPSEEK_API_KEY|GEMINI_API_KEY|VOLCENGINE.*KEY|ARK_API_KEY|SUPABASE_SERVICE|STRIPE_.*SECRET|RESEND_API_KEY|WALLET_SIGNING_SECRET/.test(match[1])) continue;
    const value = match[2].trim().replace(/^(['"])(.*)\1$/, '$2');
    if (value.length > 16 && !value.includes('your_') && bundle.includes(value)) leaked.add(match[1]);
  }
}
console.log(JSON.stringify({ providerOrServiceSecretsFoundInProductionBundle: [...leaked] }));
if (leaked.size) process.exit(1);
